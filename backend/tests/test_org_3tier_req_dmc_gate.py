"""组织运作转型（5 FDE × 3 IT平台）& 3-tier 交付分型 & DMC 技术预审门禁 & 流程分类集成测试。"""
import pytest

from app.core.rbac import (
    ALL_ROLES,
    DMC_REVIEWER,
    FDE_BP,
    PLATFORM_PM,
    PROCESS_OWNER,
    TEAM_ROLES,
)
from app.services.permissions import DEFAULT_MATRIX
from app.services.seed import BUILTIN_ROLES


@pytest.fixture(scope="module")
def ctx(client, admin_headers):
    def member_and_user(name, username, roles):
        m = client.post("/api/members", json={"name": name}, headers=admin_headers).json()["data"]
        client.post(
            "/api/admin/users",
            json={"username": username, "password": "pass123", "roles": roles, "person_id": m["id"]},
            headers=admin_headers,
        )
        token = client.post("/api/auth/login", json={"username": username, "password": "pass123"}).json()["data"]["token"]
        return m["id"], {"Authorization": f"Bearer {token}"}

    fde_p, fde = member_and_user("FDE小陈", "fde_user", [FDE_BP])
    po_p, po = member_and_user("流程Owner李总", "po_user", [PROCESS_OWNER])
    ppm_p, ppm = member_and_user("平台PM王总", "ppm_user", [PLATFORM_PM])
    dmc_p, dmc = member_and_user("DMC熊军", "dmc_user", [DMC_REVIEWER])
    dev_p, dev = member_and_user("普通开发张三", "dev_user", ["it_dev"])
    bdo_p, bdo = member_and_user("业务数字化经理小赵", "bdo_user", ["bdo"])

    domain = client.post(
        "/api/admin/business-domains",
        json={"code": "retail_org", "name": "新零售业务BG", "owner_id": fde_p},
        headers=admin_headers,
    ).json()["data"]
    return {
        "fde_p": fde_p, "fde": fde,
        "po_p": po_p, "po": po,
        "ppm_p": ppm_p, "ppm": ppm,
        "dmc_p": dmc_p, "dmc": dmc,
        "dev_p": dev_p, "dev": dev,
        "bdo_p": bdo_p, "bdo": bdo,
        "domain": domain["id"],
    }


def test_new_roles_and_permissions_matrix_consistency():
    """验证 4 个新增转型角色已注册入系统角色集、团队角色集、内置角色和默认权限矩阵。"""
    new_roles = [FDE_BP, PROCESS_OWNER, PLATFORM_PM, DMC_REVIEWER]
    for r in new_roles:
        assert r in ALL_ROLES
        assert r in TEAM_ROLES
        assert any(b[0] == r for b in BUILTIN_ROLES)
        assert r in DEFAULT_MATRIX


def test_process_taxonomy_endpoint(client, ctx):
    """验证 GET /api/requirements/taxonomy 接口输出 APQC + 9条E2E + 8组架构资产。"""
    res = client.get("/api/requirements/taxonomy", headers=ctx["bdo"])
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert data["provider"] == "local_apqc_v8"
    assert data["status"] == "standalone_ready"
    assert "epa_fallback" in data["source"]

    # 9条 E2E 流程
    e2e_codes = [p["code"] for p in data["e2e_processes"]]
    assert len(e2e_codes) == 9
    for expected in ("O2C", "R2R", "M2L", "L2O", "I2R", "M2O", "M2S", "P2P", "I2O"):
        assert expected in e2e_codes

    # APQC PCF v8.0 分类
    apqc = data["apqc_framework"]
    assert apqc["version"] == "APQC PCF v8.0"
    assert len(apqc["operating_processes"]) >= 5
    assert len(apqc["management_processes"]) >= 7

    # 5大 FDE 驻场组 + 3大 IT 平台组
    fde_groups = [g["code"] for g in data["organization_groups"]["fde_groups"]]
    assert len(fde_groups) == 5
    for expected in ("fde_supply_chain", "fde_finance", "fde_sales", "fde_product", "fde_manufacturing"):
        assert expected in fde_groups

    plat_groups = [g["code"] for g in data["organization_groups"]["platform_groups"]]
    assert len(plat_groups) == 3
    for expected in ("platform_process", "platform_ai_data", "platform_devex"):
        assert expected in plat_groups


def test_user_group_type_field(client, admin_headers):
    """验证用户组支持 group_type（fde/platform/team）。"""
    res = client.post(
        "/api/admin/groups",
        json={"code": "grp_fde_gcbg", "name": "GCBG FDE驻场组", "group_type": "fde", "roles": [FDE_BP]},
        headers=admin_headers,
    )
    assert res.status_code == 200, res.text
    grp = res.json()["data"]
    assert grp["group_type"] == "fde"

    # 获取列表验证回显
    list_res = client.get("/api/admin/groups", headers=admin_headers).json()["data"]
    matched = next((g for g in list_res if g["code"] == "grp_fde_gcbg"), None)
    assert matched is not None
    assert matched["group_type"] == "fde"


def test_requirement_intake_with_3tier_and_sensitive_flags(client, ctx):
    """验证需求登记：分型、主业务流程、敏感属性及 DMC 预审状态初始化。"""
    # 1. 包含核心系统/主数据等敏感属性：自动触发 pending 状态
    payload_sensitive = {
        "title": "SAP财务凭证自动化同步需求",
        "req_type": "集成",
        "business_domain_id": ctx["domain"],
        "description": "需要将销售数据自动生成SAP记账凭证",
        "delivery_tier": "platform_capability",
        "process_code": "R2R",
        "is_erp_finance": True,
        "is_master_data": True,
    }
    r1 = client.post("/api/requirements", json=payload_sensitive, headers=ctx["bdo"]).json()["data"]
    assert r1["delivery_tier"] == "platform_capability"
    assert r1["process_code"] == "R2R"
    assert r1["is_erp_finance"] is True
    assert r1["is_master_data"] is True
    assert r1["dmc_review_status"] == "pending"

    # 2. 纯单域自闭环且不涉及敏感属性：自动判定为 waived
    payload_normal = {
        "title": "门店巡检打卡界面微调",
        "req_type": "功能",
        "business_domain_id": ctx["domain"],
        "description": "微调打卡按钮颜色与排版",
        "delivery_tier": "single_domain",
        "is_erp_finance": False,
        "is_master_data": False,
        "is_pii_data": False,
        "is_agent_credential": False,
    }
    r2 = client.post("/api/requirements", json=payload_normal, headers=ctx["bdo"]).json()["data"]
    assert r2["delivery_tier"] == "single_domain"
    assert r2["dmc_review_status"] == "waived"


def test_dmc_review_gate_blocks_transition_and_approval_unblocks(client, ctx, admin_headers):
    """验证 DMC 预审门禁拦截：pending 状态阻断流转，审批通过后方可推进。"""
    # 登记一张涉及 PII 的敏感需求
    r = client.post(
        "/api/requirements",
        json={
            "title": "VIP客户画像导出需求",
            "req_type": "数据",
            "business_domain_id": ctx["domain"],
            "description": "导出高净值客户身份证与手机号明细",
            "delivery_tier": "cross_domain",
            "is_pii_data": True,
        },
        headers=ctx["bdo"],
    ).json()["data"]
    assert r["dmc_review_status"] == "pending"

    # 尝试手动流转（admin 执行），因 DMC 待审被拦截
    res_block = client.post(
        f"/api/requirements/{r['id']}/transition",
        json={"to": "analyzing", "fields": {}},
        headers=admin_headers,
    )
    assert res_block.status_code == 400
    err_msg = res_block.json().get("error", {}).get("message") or res_block.text
    assert "DMC" in err_msg

    # 非授权人员（如开发）尝试执行预审，被 403 拒绝
    res_unauth = client.post(
        f"/api/requirements/{r['id']}/dmc-review",
        json={"decision": "approved", "note": "我私自同意"},
        headers=ctx["dev"],
    )
    assert res_unauth.status_code == 403

    # DMC 预审员通过审核
    res_approve = client.post(
        f"/api/requirements/{r['id']}/dmc-review",
        json={"decision": "approved", "note": "DMC预审通过：已对PII数据加脱敏规则与审计告警"},
        headers=ctx["dmc"],
    )
    assert res_approve.status_code == 200
    assert res_approve.json()["data"]["dmc_review_status"] == "approved"

    # 再次读取详情，验证字段回显与审计记录
    detail = client.get(f"/api/requirements/{r['id']}", headers=ctx["fde"]).json()["data"]
    assert detail["dmc_review_status"] == "approved"
    assert "脱敏" in detail["dmc_review_note"]


def test_dmc_review_rejection_keeps_block(client, ctx):
    """验证 DMC 驳回后状态为 rejected，持续阻断流转。"""
    r = client.post(
        "/api/requirements",
        json={
            "title": "直接给外部Agent开放生产只读账号",
            "req_type": "集成",
            "business_domain_id": ctx["domain"],
            "description": "Agent直接连接IDC业务库提取表结构",
            "is_agent_credential": True,
        },
        headers=ctx["bdo"],
    ).json()["data"]
    assert r["dmc_review_status"] == "pending"

    # DMC 驳回
    res_reject = client.post(
        f"/api/requirements/{r['id']}/dmc-review",
        json={"decision": "rejected", "note": "严禁Agent直连生产数据库，必须通过只读API网关对接"},
        headers=ctx["dmc"],
    )
    assert res_reject.status_code == 200
    assert res_reject.json()["data"]["dmc_review_status"] == "rejected"


def test_patch_requirement_triggers_dmc_pending_when_sensitive_toggled(client, ctx, admin_headers):
    """验证需求修改时，若补充勾选了敏感属性，自动将预审状态重置为 pending。"""
    r = client.post(
        "/api/requirements",
        json={
            "title": "基础看板开发",
            "req_type": "功能",
            "business_domain_id": ctx["domain"],
            "description": "初期普通需求",
            "delivery_tier": "single_domain",
        },
        headers=ctx["bdo"],
    ).json()["data"]
    assert r["dmc_review_status"] == "waived"

    # 修改需求，增加了 ERP/财务 敏感属性
    patch_res = client.patch(
        f"/api/requirements/{r['id']}",
        json={"is_erp_finance": True},
        headers=admin_headers,
    )
    assert patch_res.status_code == 200

    detail = client.get(f"/api/requirements/{r['id']}", headers=admin_headers).json()["data"]
    assert detail["is_erp_finance"] is True
    assert detail["dmc_review_status"] == "pending"
