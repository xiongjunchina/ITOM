"""M112：测试流程定义对齐 FDE 运作模式及 project_flow 停用迁移。"""

import pytest
from app.db import SessionLocal
from app.models import ProcessDefinition, ProcessStep, ProcessInstance, ProcessTask, AuthUser
from app.services.migrate import align_requirement_flow_fde_m112


def test_align_requirement_flow_fde_and_deactivate_project_flow(client, admin_headers):
    db = SessionLocal()
    try:
        # 1. 模拟 IDC 生产库中的旧版定义：存在 active 的 project_flow 以及旧版的 requirement_flow
        project_def = db.query(ProcessDefinition).filter_by(code="project_flow").first()
        if not project_def:
            project_def = ProcessDefinition(code="project_flow", name="项目关键节点流程", entity_type="project", active=True)
            db.add(project_def)
            db.flush()
        else:
            project_def.active = True

        req_def = db.query(ProcessDefinition).filter_by(code="requirement_flow").first()
        if not req_def:
            req_def = ProcessDefinition(code="requirement_flow", name="需求交付流程", entity_type="requirement", active=True)
            db.add(req_def)
            db.flush()

        # 确保存在 4 个旧步骤
        existing_steps = db.query(ProcessStep).filter_by(definition_id=req_def.id).order_by(ProcessStep.seq).all()
        if not existing_steps:
            for seq in range(1, 5):
                db.add(ProcessStep(
                    definition_id=req_def.id, seq=seq, name=f"旧步骤{seq}",
                    default_role="it_bm", node_type="approval", sla_hours=48,
                ))
            db.flush()
        else:
            # 临时重置为旧名称
            existing_steps[0].name = "需求评审（业务域负责人）"
            existing_steps[0].default_role = "it_bm"

        db.commit()

        # 2. 执行 M112 迁移
        align_requirement_flow_fde_m112(db)

        # 3. 验证 project_flow 已被停用 (active=False)
        db.refresh(project_def)
        assert project_def.active is False

        # 4. 验证 requirement_flow 的 4 个步骤已按新组织模式对齐
        steps = db.query(ProcessStep).filter_by(definition_id=req_def.id).order_by(ProcessStep.seq).all()
        assert len(steps) >= 4

        s1 = steps[0]
        assert s1.name == "需求评审（FDE业务对齐）"
        assert s1.default_role == "fde_bp"
        assert s1.node_type == "approval"
        assert s1.sla_hours == 48.0
        assert s1.cc_roles == []

        s2 = steps[1]
        assert s2.name == "方案评估与路径判定"
        assert s2.default_role == "fde_bp"
        assert s2.node_type == "approval"
        assert s2.sla_hours == 72.0
        assert s2.cc_roles == ["it_dev_leader"]

        s3 = steps[2]
        assert s3.name == "实现交付（敏捷任务 / 关联项目）"
        assert s3.default_role == "it_dev_leader"
        assert s3.node_type == "processing"
        assert s3.sla_hours is None

        s4 = steps[3]
        assert s4.name == "验收与闭环"
        assert s4.default_role is None
        assert s4.node_type == "approval"
        assert s4.sla_hours == 48.0

        # 5. 验证幂等性：重复执行无报错且状态不变
        align_requirement_flow_fde_m112(db)
        db.refresh(project_def)
        assert project_def.active is False

        # 6. 验证前端 API 获取 /api/admin/process-definitions
        resp = client.get("/api/admin/process-definitions", headers=admin_headers)
        assert resp.status_code == 200, resp.text
        data = resp.json()["data"]

        req_row = next(r for r in data if r["code"] == "requirement_flow")
        assert req_row["steps"][0]["name"] == "需求评审（FDE业务对齐）"
        assert req_row["steps"][0]["default_role"] == "fde_bp"
        assert req_row["steps"][1]["name"] == "方案评估与路径判定"
        assert req_row["steps"][1]["default_role"] == "fde_bp"
        assert req_row["steps"][2]["name"] == "实现交付（敏捷任务 / 关联项目）"
        assert req_row["steps"][2]["default_role"] == "it_dev_leader"
        assert req_row["steps"][3]["name"] == "验收与闭环"
        assert req_row["steps"][3]["default_role"] is None

        proj_row = next(r for r in data if r["code"] == "project_flow")
        assert proj_row["active"] is False

    finally:
        db.close()
