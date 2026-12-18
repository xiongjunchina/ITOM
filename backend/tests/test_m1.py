def test_health(client):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json()["success"] is True


def test_login_wrong_password(client):
    resp = client.post("/api/auth/login", json={"username": "admin", "password": "wrong"})
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "LOGIN_FAILED"


def test_login_and_me(client, admin_headers):
    resp = client.get("/api/auth/me", headers=admin_headers)
    body = resp.json()
    assert body["success"] and body["data"]["username"] == "admin"
    assert "admin" in body["data"]["roles"]


def test_unauthorized_without_token(client):
    assert client.get("/api/members").status_code == 401


def test_position_and_member_crud(client, admin_headers):
    dept_id = client.post(
        "/api/admin/departments",
        json={"code": "m1_it", "name": "M1 信息技术部", "dept_type": "it"},
        headers=admin_headers,
    ).json()["data"]["id"]
    resp = client.post(
        "/api/positions", json={"name": "运维工程师", "duties": "系统运维", "headcount": 2}, headers=admin_headers
    )
    pos_id = resp.json()["data"]["id"]

    resp = client.post(
        "/api/members",
        json={"name": "张三", "department_id": dept_id, "position_id": pos_id, "skills": ["linux", "k8s"]},
        headers=admin_headers,
    )
    assert resp.json()["data"]["position_name"] == "运维工程师"
    member_id = resp.json()["data"]["id"]

    # 岗位缺口自动计算：编制 2 - 在岗 1 = 1
    resp = client.get("/api/positions", headers=admin_headers)
    row = next(p for p in resp.json()["data"] if p["id"] == pos_id)
    assert row["onboard"] == 1 and row["gap"] == 1

    resp = client.patch(f"/api/members/{member_id}", json={"name_en": "Zhang San"}, headers=admin_headers)
    assert resp.json()["data"]["name_en"] == "Zhang San"


def test_user_crud_and_rbac(client, admin_headers):
    # admin 建一个 requester 用户
    resp = client.post(
        "/api/admin/users",
        json={"username": "biz01", "password": "pass123", "roles": ["requester"]},
        headers=admin_headers,
    )
    assert resp.json()["success"], resp.text

    # requester 登录后无权写人员主数据、无权访问 admin 接口
    resp = client.post("/api/auth/login", json={"username": "biz01", "password": "pass123"})
    biz_headers = {"Authorization": f"Bearer {resp.json()['data']['token']}"}
    assert client.post("/api/members", json={"name": "李四"}, headers=biz_headers).status_code == 403
    assert client.get("/api/admin/users", headers=biz_headers).status_code == 403
    # M33：业务用户出厂默认无总览（登录落点=服务请求）
    assert client.get("/api/dashboard", headers=biz_headers).status_code == 403


def test_user_account_can_link_any_active_org_person(client, admin_headers):
    """账号覆盖全员，关联人员不能被数字化 IT 团队范围误过滤。"""
    it_department = client.post(
        "/api/admin/departments",
        json={"code": "m1_account_it", "name": "M1 账号测试 IT 部门", "dept_type": "it"},
        headers=admin_headers,
    ).json()["data"]
    business_department = client.post(
        "/api/admin/departments",
        json={"code": "m1_account_biz", "name": "M1 账号测试业务部门", "dept_type": "business"},
        headers=admin_headers,
    ).json()["data"]
    client.patch(
        "/api/admin/org-settings",
        json={"digital_team_department_ids": [it_department["id"]]},
        headers=admin_headers,
    )
    try:
        first_person = client.post(
            "/api/members",
            json={"name": "M1 业务账号人员甲", "department_id": business_department["id"]},
            headers=admin_headers,
        ).json()["data"]
        second_person = client.post(
            "/api/members",
            json={"name": "M1 业务账号人员乙", "department_id": business_department["id"]},
            headers=admin_headers,
        ).json()["data"]

        scoped_ids = {
            row["id"] for row in client.get(
                "/api/members?scope=it&page_size=2000", headers=admin_headers,
            ).json()["data"]
        }
        assert first_person["id"] not in scoped_ids

        created = client.post(
            "/api/admin/users",
            json={
                "username": "m1_business_account",
                "password": "pass123",
                "roles": ["requester"],
                "person_id": first_person["id"],
            },
            headers=admin_headers,
        )
        assert created.status_code == 200, created.text
        row = created.json()["data"]
        assert row["person_name"] == "M1 业务账号人员甲"
        assert row["person_department_name"] == "M1 账号测试业务部门"

        updated = client.patch(
            f"/api/admin/users/{row['id']}",
            json={"person_id": second_person["id"]},
            headers=admin_headers,
        )
        assert updated.status_code == 200, updated.text
        assert updated.json()["data"]["person_name"] == "M1 业务账号人员乙"

        listed = client.get(
            "/api/admin/users?q=m1_business_account", headers=admin_headers,
        ).json()["data"][0]
        assert listed["person_name"] == "M1 业务账号人员乙"
        assert listed["person_department_name"] == "M1 账号测试业务部门"
    finally:
        client.patch(
            "/api/admin/org-settings",
            json={"digital_team_department_ids": [], "digital_team_member_ids": []},
            headers=admin_headers,
        )


def test_user_can_clear_linked_person(client, admin_headers):
    dept_id = client.post(
        "/api/admin/departments",
        json={"code": "m1_unlink_it", "name": "M1 解绑测试部门", "dept_type": "it"},
        headers=admin_headers,
    ).json()["data"]["id"]
    person_id = client.post(
        "/api/members",
        json={"name": "M1 解绑测试人员", "department_id": dept_id},
        headers=admin_headers,
    ).json()["data"]["id"]
    user = client.post(
        "/api/admin/users",
        json={
            "username": "m1_unlink_user",
            "password": "pass123",
            "roles": ["it_ops"],
            "person_id": person_id,
        },
        headers=admin_headers,
    ).json()["data"]
    assert user["person_id"] == person_id

    unchanged = client.patch(
        f"/api/admin/users/{user['id']}",
        json={"roles": ["it_ops"]},
        headers=admin_headers,
    )
    assert unchanged.json()["data"]["person_id"] == person_id

    cleared = client.patch(
        f"/api/admin/users/{user['id']}",
        json={"person_id": None},
        headers=admin_headers,
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["data"]["person_id"] is None

    refreshed = client.get(
        "/api/admin/users?q=m1_unlink_user", headers=admin_headers
    ).json()["data"]
    assert refreshed[0]["person_id"] is None


def test_duplicate_username_rejected(client, admin_headers):
    resp = client.post(
        "/api/admin/users",
        json={"username": "biz01", "password": "pass123", "roles": ["requester"]},
        headers=admin_headers,
    )
    assert resp.status_code == 400 and resp.json()["error"]["code"] == "USERNAME_TAKEN"


def test_invalid_role_rejected(client, admin_headers):
    resp = client.post(
        "/api/admin/users",
        json={"username": "x01", "password": "pass123", "roles": ["superman"]},
        headers=admin_headers,
    )
    assert resp.json()["error"]["code"] == "INVALID_ROLE"


def test_is_mgr_can_read_audit_but_not_users(client, admin_headers):
    client.post(
        "/api/admin/users",
        json={"username": "sec01", "password": "pass123", "roles": ["is_mgr"]},
        headers=admin_headers,
    )
    resp = client.post("/api/auth/login", json={"username": "sec01", "password": "pass123"})
    sec_headers = {"Authorization": f"Bearer {resp.json()['data']['token']}"}
    assert client.get("/api/admin/audit-logs", headers=sec_headers).status_code == 200
    assert client.get("/api/admin/users", headers=sec_headers).status_code == 403


def test_master_data_seeded_and_audit(client, admin_headers):
    resp = client.get("/api/admin/master-data?category=closure_code", headers=admin_headers)
    assert resp.json()["total"] == 5

    resp = client.get("/api/admin/audit-logs", headers=admin_headers)
    body = resp.json()
    assert body["total"] > 0  # 前面的 CRUD 已产生审计
    assert body["data"][0]["actor_name"]

    # 验证审计选项接口与动作/关键字筛选
    opts_resp = client.get("/api/admin/audit-logs/options", headers=admin_headers)
    assert opts_resp.status_code == 200
    opts_data = opts_resp.json()["data"]
    assert "actions" in opts_data
    assert "entity_types" in opts_data
    assert "create" in opts_data["actions"]

    action_resp = client.get("/api/admin/audit-logs?action=create", headers=admin_headers)
    assert action_resp.status_code == 200
    assert all(item["action"] == "create" for item in action_resp.json()["data"])

    kw_resp = client.get("/api/admin/audit-logs?keyword=auth_user", headers=admin_headers)
    assert kw_resp.status_code == 200
    assert len(kw_resp.json()["data"]) > 0
