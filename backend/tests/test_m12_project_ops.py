"""M12：项目重启(含流程回退) / 实际起止可编辑 / IT PMO 角色。"""
import pytest


@pytest.fixture(scope="module")
def ctx(client, admin_headers):
    m = client.post("/api/members", json={"name": "PM小赵M12"}, headers=admin_headers).json()["data"]
    p = client.post("/api/projects", json={
        "name": "M12重启验证项目", "pm": m["id"],
        "planned_start": "2026-07-01", "planned_end": "2026-09-30",
    }, headers=admin_headers).json()["data"]
    return {"pid": p["id"], "pm": m["id"]}


def _transition(client, headers, pid, to, fields=None):
    return client.post(f"/api/projects/{pid}/transition", json={"to": to, "fields": fields or {}}, headers=headers)


def _detail(client, headers, pid):
    return client.get(f"/api/projects/{pid}", headers=headers).json()["data"]


def test_pmo_role_and_project_flow(client, admin_headers, ctx):
    # 内置角色含 it_pmo，默认矩阵已种
    roles = client.get("/api/admin/roles", headers=admin_headers).json()["data"]
    pmo = next(r for r in roles if r["code"] == "it_pmo")
    assert pmo["is_builtin"] and "PMO" in pmo["name"]
    perms = client.get("/api/admin/permissions", params={"role": "it_pmo"}, headers=admin_headers).json()["data"]
    assert any(e["module"] == "projects" and "create" in e["actions"] for e in perms)

    # 项目管理由状态机与成果物驱动，新建项目不强制挂载流程实例
    d = _detail(client, admin_headers, ctx["pid"])
    assert d.get("process") is None or not (d.get("process") or {}).get("steps")


def test_actual_dates_editable_and_stamp_respect(client, admin_headers, ctx):
    pid = ctx["pid"]
    # 手动编辑实际起止
    r = client.patch(f"/api/projects/{pid}", json={"actual_start": "2026-07-02", "actual_end": "2026-09-01"},
                     headers=admin_headers)
    assert r.json()["success"], r.text
    d = _detail(client, admin_headers, pid)
    assert d["actual_start"] == "2026-07-02" and d["actual_end"] == "2026-09-01"

    # 转进行中：actual_start 已有值不覆盖
    _transition(client, admin_headers, pid, "active")
    d = _detail(client, admin_headers, pid)
    assert d["actual_start"] == "2026-07-02"

    # 转已完成：actual_end 已有手动值则尊重
    _transition(client, admin_headers, pid, "completed")
    d = _detail(client, admin_headers, pid)
    assert d["actual_end"] == "2026-09-01"


def test_restart_with_process_rewind(client, admin_headers, ctx):
    pid = ctx["pid"]
    d = _detail(client, admin_headers, pid)
    assert d["status"] == "completed"

    # 关闭（M14.1 起必填理由）→ 重启为进行中
    r = _transition(client, admin_headers, pid, "closed", fields={"reason": "项目验收完成，正式关闭"})
    assert r.json()["success"], r.text
    r = _transition(client, admin_headers, pid, "active")
    assert r.json()["data"]["status"] == "active", r.text

    d = _detail(client, admin_headers, pid)
    assert d["status"] == "active"
    # 实际结束被清空（重启语义）
    assert d["actual_end"] is None


def test_delete_any_state_and_reason_required(client, admin_headers, ctx):
    """M14.1：删除不限状态；暂停/关闭必填理由（落最新动态+审计）；级联软删并解除需求挂接。"""
    m = client.post("/api/members", json={"name": "删项目PM"}, headers=admin_headers).json()["data"]
    p = client.post("/api/projects", json={
        "name": "M14待删项目", "pm": m["id"],
        "planned_start": "2026-07-01", "planned_end": "2026-08-31",
    }, headers=admin_headers).json()["data"]
    pid = p["id"]
    # 加一个 WBS 任务 + 挂一条需求
    client.post(f"/api/projects/{pid}/wbs", json={
        "name": "任务A", "assignee": m["id"], "start_date": "2026-07-01", "end_date": "2026-07-10",
    }, headers=admin_headers)
    dom = client.post("/api/admin/business-domains", json={"code": "m14d", "name": "M14域"},
                      headers=admin_headers).json()["data"]
    req = client.post("/api/requirements", json={
        "title": "挂接需求M14", "req_type": "功能", "business_domain_id": dom["id"], "description": "d",
    }, headers=admin_headers).json()["data"]
    client.patch(f"/api/requirements/{req['id']}", json={"project_id": pid}, headers=admin_headers)

    # 暂停/关闭必填理由
    _transition(client, admin_headers, pid, "active")
    r = _transition(client, admin_headers, pid, "paused")
    assert r.json()["error"]["code"] == "REASON_REQUIRED"
    r = _transition(client, admin_headers, pid, "paused", fields={"reason": "预算冻结，等待 Q4 复批"})
    assert r.json()["success"], r.text
    d = _detail(client, admin_headers, pid)
    assert d["latest_update"] == "[暂停] 预算冻结，等待 Q4 复批"  # 理由落最新动态

    # 进行中也可直接删除（M14.1 放开状态限制）——先重启回进行中验证
    _transition(client, admin_headers, pid, "active")
    r = client.delete(f"/api/projects/{pid}", headers=admin_headers)
    assert r.json()["success"], r.text
    cascade = r.json()["data"]["cascade"]
    assert cascade["wbs"] == 1 and cascade["requirements_unlinked"] == 1 and cascade.get("process_instances", 0) in (0, 1)

    # 验证级联解除：需求 project_id 置空
    detail = client.get(f"/api/requirements/{req['id']}", headers=admin_headers).json()["data"]
    assert detail["project_id"] is None and detail["project_name"] is None


def test_edit_process_steps_after_project_delete(client, admin_headers, ctx):
    """M14.2 回归：删除单据(软删实例/任务)后编辑流程步骤改名——不再撞外键 500；
    活实例存在时除知会人外的步骤字段锁定；软删步骤不参与新实例。"""
    defs = client.get("/api/admin/process-definitions", headers=admin_headers).json()["data"]
    flow = next(d for d in defs if d["entity_type"] == "problem" and d["active"])

    # 建问题→起实例→删问题（软删实例，process_task 行仍引用步骤）
    prob = client.post("/api/problems", json={
        "title": "M14.2流程编辑问题", "description": "测试", "priority": "P3"
    }, headers=admin_headers).json()["data"]
    assert client.delete(f"/api/problems/{prob['id']}", headers=admin_headers).json()["success"]

    # 活实例=0 → 允许编辑步骤：仅改第 2 步名称（用户场景）
    steps = [{k: st[k] for k in ("seq", "name", "default_role", "cc_roles", "autonomy_level", "sla_hours", "description")}
             for st in flow["steps"]]
    original_name = steps[1]["name"]
    steps[1]["name"] = "排查分析中"
    r = client.patch(f"/api/admin/process-definitions/{flow['id']}", json={"steps": steps}, headers=admin_headers)
    assert r.json()["success"], r.text
    updated = r.json()["data"]
    assert updated["steps"][1]["name"] == "排查分析中" and len(updated["steps"]) == len(steps)

    # 恢复原名保持环境干净
    steps[1]["name"] = original_name
    r = client.patch(f"/api/admin/process-definitions/{flow['id']}", json={"steps": steps}, headers=admin_headers)
    assert r.json()["success"], r.text
    assert r.json()["success"], r.text
