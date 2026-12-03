"""需求域模型（docs/04 §4，PRD §7）：五阶段协同漏斗。

M10/M117：MoSCoW 单字段升级为当前五维加权评分 + 四象限决策，历史六维记录兼容读取。
- Requirement：登记字段 + 评估结果（五维共识分/决议）+ 实现字段
- RequirementScore：评审官评分行（单人评分起步，多方共识留作增强）
- RequirementScoringConfig：权重/阈值/分档单行配置（系统管理可调，年度复审）
"""
from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import GlidBase, JsonCol


class Requirement(GlidBase):
    __tablename__ = "requirement"

    requirement_code: Mapped[str] = mapped_column(String(32), unique=True)
    # 登记（4 必填 + 来源可选）
    title: Mapped[str] = mapped_column(String(200))
    req_type: Mapped[str] = mapped_column(String(16), comment="业务/功能/数据/集成/合规")
    business_domain_id: Mapped[str] = mapped_column(ForeignKey("business_domain.id"), index=True)
    description: Mapped[str] = mapped_column(Text)
    source: Mapped[str | None] = mapped_column(String(32), comment="需求来源(字典)")
    requester: Mapped[str | None] = mapped_column(String(26), comment="提出人 auth_user.id")
    requester_name: Mapped[str | None] = mapped_column(String(64))
    department: Mapped[str | None] = mapped_column(String(64), comment="渠道/所在部门")
    expected_date: Mapped[date | None] = mapped_column(Date, comment="期望完成时间(业务侧)")
    expected_effect: Mapped[str | None] = mapped_column(Text, comment="期望效果")
    business_value_note: Mapped[str | None] = mapped_column(Text, comment="运营价值(定性)")
    # 评估阶段：五维评分（共识终值，1-5；空=未评）；d6_speed 仅兼容历史记录
    score_d1_strategy: Mapped[int | None] = mapped_column(Integer, comment="D1 战略对齐 1-5")
    score_d2_value: Mapped[int | None] = mapped_column(Integer, comment="D2 业务价值 1-5")
    score_d3_tech: Mapped[int | None] = mapped_column(Integer, comment="D3 技术可行性 1-5")
    score_d4_org: Mapped[int | None] = mapped_column(Integer, comment="D4 业务成熟度（兼容列名 d4_org）1-5")
    score_d5_risk: Mapped[int | None] = mapped_column(Integer, comment="D5 风险等级 1-5(反向)")
    score_d6_speed: Mapped[int | None] = mapped_column(Integer, comment="历史 D6 价值速度 1-5；新评分不再要求")
    decision: Mapped[str | None] = mapped_column(String(16), comment="最终决议：立项/搁置/驳回")
    solution_type: Mapped[str | None] = mapped_column(String(16), comment="方案类型（M16）：二次开发/新购系统")
    prd_effort: Mapped[float | None] = mapped_column(Float, comment="PRD 人天")
    dev_effort: Mapped[float | None] = mapped_column(Float, comment="开发人天")
    # 在实际执行“转开发实现/转项目管理”时冻结路径；不回填历史记录，避免评分阈值调整后改写既有流转事实。
    implementation_route: Mapped[str | None] = mapped_column(String(32), comment="实现路径快照：需求开发实现/转项目管理")
    # 新组织运作三层交付分型
    delivery_tier: Mapped[str | None] = mapped_column(String(32), default="single_domain", comment="三层交付：single_domain(单领域)/platform_capability(共用能力)/cross_domain(跨领域)")
    # DMC 升级边界与敏感标记（触发强制技术预审）
    is_erp_finance: Mapped[bool] = mapped_column(Boolean, default=False, comment="涉及ERP/财务系统变更")
    is_master_data: Mapped[bool] = mapped_column(Boolean, default=False, comment="涉及生产主数据变更")
    is_pii_data: Mapped[bool] = mapped_column(Boolean, default=False, comment="涉及PII个人敏感数据")
    is_agent_credential: Mapped[bool] = mapped_column(Boolean, default=False, comment="涉及Agent凭证/密钥/外部接口")
    # DMC 技术预审流
    dmc_review_status: Mapped[str | None] = mapped_column(String(32), default=None, comment="DMC技术预审状态：pending(待预审)/approved(已通过)/rejected(已驳回)/waived(无需预审)")
    dmc_reviewed_by: Mapped[str | None] = mapped_column(String(26), comment="DMC预审人 auth_user.id")
    dmc_reviewed_at: Mapped[datetime | None] = mapped_column(DateTime, comment="DMC预审时间")
    dmc_review_note: Mapped[str | None] = mapped_column(Text, comment="DMC预审意见")
    # APQC / 端到端流程归属
    process_code: Mapped[str | None] = mapped_column(String(64), index=True, comment="标准流程编码，如 O2C, P2P, APQC-4.2.1")
    process_name: Mapped[str | None] = mapped_column(String(128), comment="标准流程名称")
    process_owner_id: Mapped[str | None] = mapped_column(ForeignKey("org_member.id"), comment="流程责任人")
    overall_pm_id: Mapped[str | None] = mapped_column(ForeignKey("org_member.id"), comment="跨领域整体交付负责人")
    fde_bp_id: Mapped[str | None] = mapped_column(ForeignKey("org_member.id"), comment="业务FDE BP负责人")
    # 预留未来 EPA 资产正式导入后的集成接口字段（当前允许 NULL）
    epa_process_id: Mapped[str | None] = mapped_column(String(64), comment="EPA系统永久流程定义ID (预留)")
    epa_revision_id: Mapped[str | None] = mapped_column(String(64), comment="EPA发布版本修订ID (预留)")
    epa_diagram_url: Mapped[str | None] = mapped_column(String(255), comment="EPA流程画布URL (预留)")
    # 分析阶段
    moscow: Mapped[str | None] = mapped_column(String(2), comment="M/S/C/W（辅助标签）")
    owner: Mapped[str | None] = mapped_column(ForeignKey("org_member.id"), comment="负责人")
    target_date: Mapped[date | None] = mapped_column(Date, comment="排期目标日期(内部)")
    solution: Mapped[str | None] = mapped_column(Text, comment="解决方案")
    acceptance_criteria: Mapped[list | None] = mapped_column(JsonCol, default=list, comment="[{text, checked}]")
    # 实现阶段
    project_id: Mapped[str | None] = mapped_column(ForeignKey("project.id"), index=True)
    # 派生/打点
    status: Mapped[str] = mapped_column(String(32), default="registered", index=True)
    registered_at: Mapped[datetime | None] = mapped_column(DateTime)
    evaluating_at: Mapped[datetime | None] = mapped_column(DateTime)
    analyzing_at: Mapped[datetime | None] = mapped_column(DateTime)
    implementing_at: Mapped[datetime | None] = mapped_column(DateTime)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime)
    closure_note: Mapped[str | None] = mapped_column(Text, comment="关闭说明/遗留说明")
    parent_requirement_id: Mapped[str | None] = mapped_column(ForeignKey("requirement.id"))
    remarks: Mapped[str | None] = mapped_column(Text)


class RequirementScore(GlidBase):
    """评审官评分行。单人评分起步：一条 is_consensus=True 即为终值；
    多方评审时可存多条个人初评，共识行回填到 Requirement.score_d1-d5；d6_speed 仅兼容历史评审。"""
    __tablename__ = "requirement_score"

    requirement_id: Mapped[str] = mapped_column(ForeignKey("requirement.id"), index=True)
    reviewer_id: Mapped[str | None] = mapped_column(String(26), comment="评审官 auth_user.id")
    reviewer_name: Mapped[str | None] = mapped_column(String(64))
    reviewer_role: Mapped[str | None] = mapped_column(String(32), comment="业务/技术/PMO/财务")
    role_weight: Mapped[float | None] = mapped_column(Float, comment="角色评分权重")
    d1_strategy: Mapped[int | None] = mapped_column(Integer)
    d2_value: Mapped[int | None] = mapped_column(Integer)
    d3_tech: Mapped[int | None] = mapped_column(Integer)
    d4_org: Mapped[int | None] = mapped_column(Integer, comment="业务成熟度（兼容列名）")
    d5_risk: Mapped[int | None] = mapped_column(Integer)
    d6_speed: Mapped[int | None] = mapped_column(Integer, comment="历史 D6；新评分不再要求")
    is_consensus: Mapped[bool] = mapped_column(default=False, comment="是否为最终共识值")
    comment: Mapped[str | None] = mapped_column(Text)


class RequirementScoringConfig(GlidBase):
    """需求评分规则单行配置（系统管理可调，年度复审）。"""
    __tablename__ = "requirement_scoring_config"

    weights: Mapped[dict | None] = mapped_column(
        JsonCol, comment="当前五维权重 {d1..d5}，风险按 (6-D5) 反向计入"
    )
    legacy_weights: Mapped[dict | None] = mapped_column(
        JsonCol, comment="历史六维权重快照 {d1..d6}；仅用于已有 D6 的记录"
    )
    thresholds: Mapped[dict | None] = mapped_column(
        JsonCol, comment="四象限阈值 {total, strategic, viable}"
    )
    rubric: Mapped[dict | None] = mapped_column(
        JsonCol, comment="五维 1-5 分档说明 {d1:{5:..,4:..}, ...}"
    )
    role_weights: Mapped[dict | None] = mapped_column(
        JsonCol, comment="评审角色权重 {业务:0.4, 技术:0.3, PMO:0.2, 财务:0.1}"
    )
    effort_threshold: Mapped[float | None] = mapped_column(
        Float, comment="转项目人天阈值（M16）：二开人天≥阈值 或 新购系统 → 转项目管理；默认 20"
    )
    review_assignees: Mapped[dict | None] = mapped_column(
        JsonCol, comment="方案评估指派（M16）{pdm_leader: 人员id主责, dev_leader: 人员id知会}"
    )


class RequirementTask(GlidBase):
    __tablename__ = "requirement_task"

    task_code: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    requirement_id: Mapped[str | None] = mapped_column(ForeignKey("requirement.id"), index=True)
    registrar: Mapped[str | None] = mapped_column(ForeignKey("org_member.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text, comment="任务描述")
    assignee: Mapped[str] = mapped_column(ForeignKey("org_member.id"))
    plan_date: Mapped[date | None] = mapped_column(Date)
    plan_effort: Mapped[float | None] = mapped_column(Float, comment="计划工天")
    actual_effort: Mapped[float | None] = mapped_column(Float, comment="实际工天")
    status: Mapped[str] = mapped_column(String(16), default="待处理", comment="待处理/进行中/已完成")
    done_at: Mapped[datetime | None] = mapped_column(DateTime)
