"""企业流程架构与端到端流程字典服务（适配新组织运作方式与 APQC 统一语言）。

本模块实现独立运作的轻量流程字典体系，内置 9 大端到端业务流程与 APQC PCF 分类标准，
并通过适配器协议（ProcessMetadataProvider）预留未来对接 EPA 流程治理平台的标准接口契约。
在 EPA 数据为空或尚未发布时，ITOM 100% 独立闭环运作；未来 EPA 资产成熟后可无缝升阶为联邦数据源。
"""
from typing import Any, Protocol
from sqlalchemy.orm import Session

# 9 大端到端流程字典（对齐数字化组织转型方案及流程责任人配置）
E2E_PROCESSES = [
    {
        "code": "O2C",
        "name": "Order to Cash（订单到回款）",
        "category": "core_business",
        "default_owner_name": "书豪",
        "scope": "销售订单、履约、开票、应收与回款对账",
    },
    {
        "code": "R2R",
        "name": "Record to Report（记录到报告）",
        "category": "finance_governance",
        "default_owner_name": "书豪",
        "scope": "总账核算、关账结账、合并报表与财务披露",
    },
    {
        "code": "M2L",
        "name": "Market to Lead（市场到线索）",
        "category": "marketing_sales",
        "default_owner_name": "王兵",
        "scope": "市场营销、渠道投放、活动触达与商机线索孵化",
    },
    {
        "code": "L2O",
        "name": "Lead to Order（线索到订单）",
        "category": "marketing_sales",
        "default_owner_name": "王兵",
        "scope": "线索分配、客户跟进、报价方案与销售成单签约",
    },
    {
        "code": "I2R",
        "name": "Issue to Resolution（问题到解决）",
        "category": "service_support",
        "default_owner_name": "王兵",
        "scope": "客户申诉、客诉协同、质量问题根因与闭环复盘",
    },
    {
        "code": "M2O",
        "name": "Make to Order（按单生产）",
        "category": "manufacturing",
        "default_owner_name": "陈军",
        "scope": "定制订单拆解、排产排程、齐套工单与柔性生产交付",
    },
    {
        "code": "M2S",
        "name": "Make to Stock（备库生产）",
        "category": "manufacturing",
        "default_owner_name": "陈军",
        "scope": "销售预测、主生产计划(MPS)、安全库存与备货生产",
    },
    {
        "code": "P2P",
        "name": "Procure to Pay（采购到付款）",
        "category": "supply_chain",
        "default_owner_name": "黄辰",
        "scope": "采购寻源、采购订单、收货入库与对账开票付款",
    },
    {
        "code": "I2O",
        "name": "Inbound to Outbound（入库到出库）",
        "category": "supply_chain",
        "default_owner_name": "港辉",
        "scope": "仓储入库理货、库存管理、库内移库与拣货打包出库",
    },
]

# APQC PCF v8.0 核心业务分类域（L1 级标准语言）
APQC_PCF_DOMAINS = [
    {"code": "1.0", "name": "愿景与战略制定 (Develop Vision and Strategy)", "type": "operating"},
    {"code": "2.0", "name": "产品研发与工程设计 (Develop and Manage Products and Services)", "type": "operating"},
    {"code": "3.0", "name": "市场营销与销售管理 (Market and Sell Products and Services)", "type": "operating"},
    {"code": "4.0", "name": "交付运营与实体交付 (Deliver Physical Products)", "type": "operating"},
    {"code": "5.0", "name": "客户服务与售后支持 (Deliver Services)", "type": "operating"},
    {"code": "6.0", "name": "人力资本开发与管理 (Manage Human Capital)", "type": "management"},
    {"code": "7.0", "name": "信息技术治理与服务 (Manage Information Technology)", "type": "management"},
    {"code": "8.0", "name": "财务资产与资本管理 (Manage Financial Resources)", "type": "management"},
    {"code": "9.0", "name": "固定资产与环境管理 (Acquire, Construct, and Manage Assets)", "type": "management"},
    {"code": "10.0", "name": "企业风险与合规安全 (Manage Enterprise Risk, Compliance, and Security)", "type": "management"},
    {"code": "11.0", "name": "外部关系与公共事务 (Manage External Relationships)", "type": "management"},
    {"code": "12.0", "name": "企业数字化与商业能力提升 (Develop and Manage Business Capabilities)", "type": "management"},
]

# 5 个业务 FDE 派驻组与 3 个专业平台能力组
ORGANIZATION_GROUPS = {
    "fde_groups": [
        {"code": "fde_supply_chain", "name": "供应链FDE组", "bp_name": "贺莉", "scope": "供应链、采购、仓储物流业务一线需求初判与闭环"},
        {"code": "fde_finance", "name": "财务FDE组", "bp_name": "郑梦瑜", "scope": "财务核算、资金、税务、预算业务一线需求初判与闭环"},
        {"code": "fde_sales", "name": "销售FDE组", "bp_name": "吴伟", "scope": "全渠道营销、电商、客户运营业务一线需求初判与闭环"},
        {"code": "fde_product", "name": "产品FDE组", "bp_name": "于建桃", "scope": "商品企划、产品研发、生命周期管理一线需求初判与闭环"},
        {"code": "fde_manufacturing", "name": "制造FDE组", "bp_name": "陈国春", "scope": "智能制造、工厂车间、生产排程业务一线需求初判与闭环"},
    ],
    "platform_groups": [
        {"code": "platform_process", "name": "流程自动化组", "leader_name": "书豪", "scope": "跨领域流程编排、系统集成、审批流与自动化组件"},
        {"code": "platform_ai_data", "name": "AI数据组", "leader_name": "陈欣", "scope": "共用AI能力、数据产品、指标标准与场景评估"},
        {"code": "platform_devex", "name": "Devex组", "leader_name": "朱辉", "scope": "工程标准、研发工具、发布运行、可观测性与权限安全"},
    ],
}


class ProcessMetadataProvider(Protocol):
    """流程元数据提供者接口协议（预留未来与 EPA 系统适配集成）。"""

    def get_e2e_processes(self, db: Session) -> list[dict[str, Any]]:
        ...

    def get_apqc_domains(self, db: Session) -> list[dict[str, Any]]:
        ...

    def get_process_by_code(self, db: Session, code: str) -> dict[str, Any] | None:
        ...


class LocalTaxonomyProvider:
    """本地内置流程字典提供者（当前独立运作模式）。"""

    def get_e2e_processes(self, db: Session) -> list[dict[str, Any]]:
        return list(E2E_PROCESSES)

    def get_apqc_domains(self, db: Session) -> list[dict[str, Any]]:
        return list(APQC_PCF_DOMAINS)

    def get_process_by_code(self, db: Session, code: str) -> dict[str, Any] | None:
        for p in E2E_PROCESSES:
            if p["code"].upper() == code.strip().upper():
                return p
        for d in APQC_PCF_DOMAINS:
            if d["code"] == code.strip():
                return d
        return None


class EPAFederatedProvider:
    """EPA 远程联邦数据源适配器（预留扩展契约，当前为空数据待就绪状态）。"""

    def __init__(self, epa_base_url: str = "http://127.0.0.1:4175"):
        self.epa_base_url = epa_base_url.rstrip("/")

    def get_e2e_processes(self, db: Session) -> list[dict[str, Any]]:
        # 未来 EPA 流程资产导入发布后，通过只读 API 拉取 EPA 已发布的端到端流程
        return list(E2E_PROCESSES)

    def get_apqc_domains(self, db: Session) -> list[dict[str, Any]]:
        return list(APQC_PCF_DOMAINS)

    def get_process_by_code(self, db: Session, code: str) -> dict[str, Any] | None:
        return LocalTaxonomyProvider().get_process_by_code(db, code)


_default_provider = LocalTaxonomyProvider()


def get_taxonomy_provider() -> ProcessMetadataProvider:
    return _default_provider


def get_process_taxonomy(db: Session) -> dict[str, Any]:
    """获取完整的流程与组织元数据字典。"""
    provider = get_taxonomy_provider()
    apqc_domains = provider.get_apqc_domains(db)
    return {
        "provider": "local_apqc_v8",
        "status": "standalone_ready",
        "source": "embedded_apqc_pcf_v8_with_epa_fallback",
        "e2e_processes": provider.get_e2e_processes(db),
        "apqc_domains": apqc_domains,
        "apqc_framework": {
            "version": "APQC PCF v8.0",
            "operating_processes": [d for d in apqc_domains if d["type"] == "operating"],
            "management_processes": [d for d in apqc_domains if d["type"] == "management"],
        },
        "organization_groups": ORGANIZATION_GROUPS,
        "delivery_tiers": [
            {"code": "single_domain", "name": "单领域需求", "description": "由业务BG派驻FDE牵头在内部闭环完成，减少不必要升级"},
            {"code": "platform_capability", "name": "共用能力需求", "description": "由专业能力平台组牵头，FDE提供场景并参与验证"},
            {"code": "cross_domain", "name": "跨领域需求", "description": "指定整体交付负责人，端到端流程责任人与各领域BP共同推进"},
        ],
        "dmc_review_rules": {
            "is_erp_finance": "涉及ERP/财务系统变更（强制触发DMC技术预审）",
            "is_master_data": "涉及生产主数据变更（强制触发DMC技术预审）",
            "is_pii_data": "涉及PII个人隐私数据（强制触发DMC技术预审）",
            "is_agent_credential": "涉及Agent凭证/API密钥/外部凭证（强制触发DMC技术预审）",
        },
        "epa_integration": {
            "mode": "standalone",
            "ready": False,
            "message": "ITOM当前使用本地内置APQC及端到端流程字典独立闭环运作；已预留EPA集成接口契约",
        },
    }
