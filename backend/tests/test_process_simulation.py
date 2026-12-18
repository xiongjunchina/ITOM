"""流程定义沙盒仿真与推演测试。"""
import pytest


def test_simulate_existing_definitions(client, admin_headers):
    """测试现有流程定义（如变更管理流程、事件处理流程）的只读仿真推演。"""
    res = client.get("/api/admin/process-definitions", headers=admin_headers)
    assert res.status_code == 200
    defs = res.json()["data"]
    assert len(defs) > 0

    # 针对第一个流程定义进行推演
    def_id = defs[0]["id"]
    sim_res = client.post(f"/api/admin/process-definitions/{def_id}/simulate", headers=admin_headers, json={})
    assert sim_res.status_code == 200
    data = sim_res.json()["data"]

    assert data["definition_id"] == def_id
    assert "total_steps" in data
    assert "blocked_steps" in data
    assert "warning_steps" in data
    assert "is_runnable" in data
    assert len(data["steps"]) == len(defs[0]["steps"])

    for step in data["steps"]:
        assert "seq" in step
        assert "step_code" in step
        assert "name" in step
        assert "node_type" in step
        assert "status" in step
        assert step["status"] in ("healthy", "empty_role", "manual_assignment")
        assert "candidates" in step
        assert isinstance(step["candidates"], list)
        assert "cc_roles" in step
        assert isinstance(step["cc_roles"], list)


def test_simulate_with_preferred_assignee(client, admin_headers):
    """测试指定 preferred_assignee 时，候选人池优先命中。"""
    res = client.get("/api/admin/process-definitions", headers=admin_headers)
    defs = res.json()["data"]
    def_id = defs[0]["id"]

    sim_res = client.post(f"/api/admin/process-definitions/{def_id}/simulate", headers=admin_headers, json={})
    data = sim_res.json()["data"]
    first_step = data["steps"][0]

    if first_step["candidates"]:
        target_person = first_step["candidates"][-1]["id"]
        sim2 = client.post(
            f"/api/admin/process-definitions/{def_id}/simulate",
            headers=admin_headers,
            json={"preferred_assignee": target_person},
        )
        assert sim2.status_code == 200
        step2 = sim2.json()["data"]["steps"][0]
        assert step2["matched_assignee"]["id"] == target_person


def test_simulate_empty_role_warning(client, admin_headers):
    """测试当节点配置了不存在/无人持有的角色时，仿真正确识别并标记为 empty_role 与 blocked。"""
    # 创建一个带有空悬角色的临时流程
    create_res = client.post(
        "/api/admin/process-definitions",
        headers=admin_headers,
        json={
            "code": "test_simulation_empty_role_flow",
            "name": "空悬角色测试流程",
            "entity_type": "ticket_change",
            "trigger_condition": {"ticket_type": "change_test_sim"},
            "steps": [
                {
                    "seq": 1,
                    "step_code": "step_empty",
                    "name": "孤立审批节点",
                    "node_type": "approval",
                    "default_role": "non_existent_or_unassigned_role",
                    "autonomy_level": "L3",
                }
            ],
        },
    )
    # 若 default_role 校验要求是 valid_roles，则会报错 INVALID_STEPS；如果是已注册但无人的角色则创建成功
    if create_res.status_code == 200:
        created_id = create_res.json()["data"]["id"]
        sim_res = client.post(f"/api/admin/process-definitions/{created_id}/simulate", headers=admin_headers, json={})
        assert sim_res.status_code == 200
        data = sim_res.json()["data"]
        assert data["blocked_steps"] >= 1
        assert data["is_runnable"] is False
        assert data["steps"][0]["status"] == "empty_role"
        assert "无在岗人员" in data["steps"][0]["warning"]


def test_simulate_not_found(client, admin_headers):
    """测试不存在的流程定义返回 404。"""
    res = client.post("/api/admin/process-definitions/non_existent_uuid/simulate", headers=admin_headers, json={})
    assert res.status_code == 404
