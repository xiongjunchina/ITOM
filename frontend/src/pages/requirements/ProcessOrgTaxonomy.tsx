import { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Divider,
  Empty,
  Row,
  Space,
  Spin,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import {
  ApartmentOutlined,
  AppstoreOutlined,
  ArrowRightOutlined,
  CheckCircleOutlined,
  ClusterOutlined,
  DeploymentUnitOutlined,
  FileProtectOutlined,
  SafetyCertificateOutlined,
  ShareAltOutlined,
  SolutionOutlined,
  SwapOutlined,
  TeamOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';

const { Title, Paragraph, Text } = Typography;

interface E2EProcessItem {
  code: string;
  name: string;
  category: string;
  default_owner_name: string;
  scope: string;
}

interface ApqcDomainItem {
  code: string;
  name: string;
  type: 'operating' | 'management';
}

interface FdeGroupItem {
  code: string;
  name: string;
  bp_name: string;
  scope: string;
}

interface PlatformGroupItem {
  code: string;
  name: string;
  leader_name: string;
  scope: string;
}

interface DeliveryTierItem {
  code: string;
  name: string;
  description: string;
}

interface TaxonomyData {
  provider: string;
  status: string;
  source: string;
  e2e_processes: E2EProcessItem[];
  apqc_domains: ApqcDomainItem[];
  organization_groups: {
    fde_groups: FdeGroupItem[];
    platform_groups: PlatformGroupItem[];
  };
  delivery_tiers: DeliveryTierItem[];
  dmc_review_rules: Record<string, string>;
  epa_integration: {
    mode: string;
    ready: boolean;
    message: string;
  };
}

export default function ProcessOrgTaxonomy() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<TaxonomyData | null>(null);

  useEffect(() => {
    setLoading(true);
    api
      .get<TaxonomyData>('/requirements/taxonomy')
      .then((res: any) => {
        if (res) {
          const payload = res.e2e_processes ? res : (res.data?.e2e_processes ? res.data : (res.data || res));
          setData(payload);
        }
      })
      .catch((err) => {
        console.error('Failed to load taxonomy:', err);
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: '60px 0' }}>
        <Spin size="large" tip="正在加载组织架构与流程资产大盘..." />
      </div>
    );
  }

  if (!data) {
    return <Empty description="未能加载流程与组织架构数据" style={{ margin: '40px 0' }} />;
  }

  const {
    e2e_processes = [],
    apqc_domains = [],
    organization_groups = { fde_groups: [], platform_groups: [] },
    delivery_tiers = [],
    dmc_review_rules = {},
    epa_integration,
  } = data;

  const operatingDomains = apqc_domains.filter((d) => d.type === 'operating');
  const managementDomains = apqc_domains.filter((d) => d.type === 'management');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* 顶部标题与 EPA 解耦状态横幅 */}
      <Card styles={{ body: { padding: '16px 20px' } }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <Space align="center" size={12}>
              <Title level={4} style={{ margin: 0 }}>
                <ClusterOutlined style={{ color: '#1677ff', marginRight: 8 }} />
                数字化组织架构与流程资产大盘
              </Title>
              <Tag color="cyan">APQC PCF v8.0 流程基准</Tag>
              <Tag color="purple">业务BG驻场 × IT平台协同矩阵</Tag>
              <Tag color="green">独立运作 (Standalone)</Tag>
            </Space>
            <Paragraph type="secondary" style={{ margin: '6px 0 0', fontSize: 13 }}>
              全景呈现 5 大业务 BG 驻场组与 3 大专业能力平台组的矩阵式协同分工，映射 9 大端到端流程、12 大 APQC 流程域及 DMC 预审门禁机制。
            </Paragraph>
          </div>
          <Space>
            <Button
              type="primary"
              icon={<SafetyCertificateOutlined />}
              onClick={() => navigate('/requirements/overview?tab=dmc')}
            >
              DMC 技术预审工作台
            </Button>
            <Button icon={<SolutionOutlined />} onClick={() => navigate('/requirements/overview')}>
              查看需求看板
            </Button>
          </Space>
        </div>

        {/* EPA 解耦与运行机制提示 */}
        <Alert
          type="info"
          showIcon
          style={{ marginTop: 14 }}
          message={
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <span>
                <strong>企业流程架构系统 (EPA) 解耦运行状态：</strong>
                {epa_integration?.message || 'ITOM 当前基于内置 APQC PCF v8.0 流程字典独立运作，不强依赖外部未导入数据的 EPA 系统；已预备标准对接契约。'}
              </span>
              <Tag color="blue">当前模式：{epa_integration?.mode === 'standalone' ? '独立闭环运行 (Standalone Ready)' : epa_integration?.mode}</Tag>
            </div>
          }
        />
      </Card>

      {/* 主体分标签大盘 */}
      <Tabs
        type="card"
        defaultActiveKey="matrix"
        items={[
          {
            key: 'matrix',
            label: (
              <span>
                <DeploymentUnitOutlined /> 业务BG驻场 × IT平台协同矩阵
              </span>
            ),
            children: (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {/* 矩阵协同三栏布局 */}
                <Row gutter={[16, 16]}>
                  {/* 左栏：5 大业务 BG 驻场组 (FDE) */}
                  <Col xs={24} lg={8}>
                    <Card
                      title={
                        <Space>
                          <TeamOutlined style={{ color: '#1677ff' }} />
                          <span>业务BG派驻组 (FDE 业务驻场)</span>
                          <Badge count={organization_groups.fde_groups.length} style={{ backgroundColor: '#1677ff' }} />
                        </Space>
                      }
                      extra={<Text type="secondary" style={{ fontSize: 12 }}>业务一线初判与闭环</Text>}
                      style={{ height: '100%' }}
                    >
                      <Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }}>
                        深入业务一线，负责业务痛点识别、需求敏捷初判、就地敏捷闭环以及跨团队需求提报。
                      </Paragraph>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {organization_groups.fde_groups.map((g) => (
                          <Card
                            key={g.code}
                            size="small"
                            hoverable
                            style={{ borderLeft: '4px solid #1677ff', background: '#fcfdff' }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <Text strong>{g.name}</Text>
                              <Tag color="blue">BP: {g.bp_name}</Tag>
                            </div>
                            <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.65)', marginTop: 4 }}>
                              {g.scope}
                            </div>
                          </Card>
                        ))}
                      </div>
                    </Card>
                  </Col>

                  {/* 中栏：三层交付分型与协同接力 */}
                  <Col xs={24} lg={8}>
                    <Card
                      title={
                        <Space>
                          <SwapOutlined style={{ color: '#fa8c16' }} />
                          <span>需求协同分型 (3-Tier 交付机制)</span>
                        </Space>
                      }
                      extra={<Text type="secondary" style={{ fontSize: 12 }}>按复杂度分类排产</Text>}
                      style={{ height: '100%' }}
                    >
                      <Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }}>
                        避免“小需求拖累平台、大平台沦为外包”，根据需求影响半径与技术深度实施三层分型：
                      </Paragraph>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {delivery_tiers.map((t) => {
                          const tagColor =
                            t.code === 'single_domain'
                              ? 'blue'
                              : t.code === 'platform_capability'
                              ? 'purple'
                              : 'orange';
                          const borderColor =
                            t.code === 'single_domain'
                              ? '#1677ff'
                              : t.code === 'platform_capability'
                              ? '#722ed1'
                              : '#fa8c16';
                          return (
                            <Card
                              key={t.code}
                              size="small"
                              style={{ borderLeft: `4px solid ${borderColor}`, background: '#fffaf5' }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <Text strong>{t.name}</Text>
                                <Tag color={tagColor}>{t.code}</Tag>
                              </div>
                              <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.65)', marginTop: 4 }}>
                                {t.description}
                              </div>
                            </Card>
                          );
                        })}
                      </div>

                      <Divider style={{ margin: '14px 0 10px' }} />

                      <div style={{ background: '#f5f5f5', padding: '10px 12px', borderRadius: 6 }}>
                        <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
                          <ShareAltOutlined style={{ marginRight: 6 }} /> 协同闭环泳道 (Handoff Flow)
                        </Text>
                        <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.65)', lineHeight: '20px' }}>
                          业务目标/痛点 → <strong>FDE业务初判</strong> → <strong>3-Tier交付分型</strong> → 平台交付/联合开发 → <strong>FDE场景验收</strong> → 运营保障
                        </div>
                      </div>
                    </Card>
                  </Col>

                  {/* 右栏：3 大专业能力平台组 */}
                  <Col xs={24} lg={8}>
                    <Card
                      title={
                        <Space>
                          <AppstoreOutlined style={{ color: '#722ed1' }} />
                          <span>IT 专业能力平台组 (Platform Teams)</span>
                          <Badge count={organization_groups.platform_groups.length} style={{ backgroundColor: '#722ed1' }} />
                        </Space>
                      }
                      extra={<Text type="secondary" style={{ fontSize: 12 }}>共用工程与能力底座</Text>}
                      style={{ height: '100%' }}
                    >
                      <Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }}>
                        负责跨业务公共能力资产沉淀、工程研发效能、AI与数据产品以及基础架构标准治理。
                      </Paragraph>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {organization_groups.platform_groups.map((g) => (
                          <Card
                            key={g.code}
                            size="small"
                            hoverable
                            style={{ borderLeft: '4px solid #722ed1', background: '#faf8ff' }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <Text strong>{g.name}</Text>
                              <Tag color="purple">Leader: {g.leader_name}</Tag>
                            </div>
                            <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.65)', marginTop: 4 }}>
                              {g.scope}
                            </div>
                          </Card>
                        ))}
                      </div>
                    </Card>
                  </Col>
                </Row>
              </div>
            ),
          },
          {
            key: 'e2e',
            label: (
              <span>
                <ApartmentOutlined /> 9 大端到端核心业务流程
              </span>
            ),
            children: (
              <Row gutter={[16, 16]}>
                {e2e_processes.map((p) => (
                  <Col xs={24} sm={12} md={8} key={p.code}>
                    <Card
                      hoverable
                      size="small"
                      title={
                        <Space>
                          <Tag color="geekblue" style={{ fontSize: 13, fontWeight: 'bold' }}>
                            {p.code}
                          </Tag>
                          <span style={{ fontSize: 14 }}>{p.name.split('（')[0]}</span>
                        </Space>
                      }
                      extra={
                        <Tag color="blue" icon={<CheckCircleOutlined />}>
                          负责人: {p.default_owner_name}
                        </Tag>
                      }
                      actions={[
                        <Button
                          key="filter"
                          type="link"
                          size="small"
                          icon={<ArrowRightOutlined />}
                          onClick={() => navigate(`/requirements/overview?q=${p.code}`)}
                        >
                          查看该流程关联需求
                        </Button>,
                      ]}
                    >
                      <div style={{ minHeight: 60 }}>
                        <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
                          {p.name}
                        </Text>
                        <div style={{ fontSize: 13, color: 'rgba(0,0,0,0.75)' }}>{p.scope}</div>
                      </div>
                    </Card>
                  </Col>
                ))}
              </Row>
            ),
          },
          {
            key: 'apqc',
            label: (
              <span>
                <ThunderboltOutlined /> APQC PCF v8.0 流程分类框架 (12大域)
              </span>
            ),
            children: (
              <Row gutter={[16, 16]}>
                <Col xs={24} md={12}>
                  <Card
                    title={
                      <Space>
                        <Tag color="blue">1.0 - 5.0</Tag>
                        <span>运营类核心流程域 (Operating Processes)</span>
                      </Space>
                    }
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {operatingDomains.map((d) => (
                        <div
                          key={d.code}
                          style={{
                            padding: '10px 14px',
                            background: '#f8faff',
                            border: '1px solid #e6f4ff',
                            borderRadius: 6,
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                          }}
                        >
                          <Space>
                            <Tag color="blue">{d.code}</Tag>
                            <Text strong>{d.name}</Text>
                          </Space>
                          <Tag color="processing">运营主线</Tag>
                        </div>
                      ))}
                    </div>
                  </Card>
                </Col>
                <Col xs={24} md={12}>
                  <Card
                    title={
                      <Space>
                        <Tag color="cyan">6.0 - 12.0</Tag>
                        <span>管理与支持类流程域 (Management & Support)</span>
                      </Space>
                    }
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {managementDomains.map((d) => (
                        <div
                          key={d.code}
                          style={{
                            padding: '10px 14px',
                            background: '#f6ffed',
                            border: '1px solid #b7eb8f',
                            borderRadius: 6,
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                          }}
                        >
                          <Space>
                            <Tag color="green">{d.code}</Tag>
                            <Text strong>{d.name}</Text>
                          </Space>
                          <Tag color="success">管理治理</Tag>
                        </div>
                      ))}
                    </div>
                  </Card>
                </Col>
              </Row>
            ),
          },
          {
            key: 'dmc',
            label: (
              <span>
                <FileProtectOutlined /> DMC 数字化管理委员会治理机制
              </span>
            ),
            children: (
              <Card>
                <Alert
                  type="warning"
                  showIcon
                  message="DMC 技术预审门禁说明"
                  description="为保障核心业务连续性与数据安全，凡触发以下任一技术红线属性的需求，必须经过数字化管理委员会 (DMC) 预审通过后方可转入实质方案设计与开发交付。"
                  style={{ marginBottom: 16 }}
                />
                <Row gutter={[16, 16]}>
                  {Object.entries(dmc_review_rules).map(([key, desc]) => (
                    <Col xs={24} sm={12} key={key}>
                      <Card
                        size="small"
                        style={{ borderLeft: '4px solid #faad14', background: '#fffbe6' }}
                      >
                        <Space align="start">
                          <SafetyCertificateOutlined style={{ color: '#faad14', fontSize: 18, marginTop: 2 }} />
                          <div>
                            <Text strong style={{ fontSize: 14 }}>
                              {key === 'is_erp_finance'
                                ? 'ERP / 财务核心逻辑'
                                : key === 'is_master_data'
                                ? '生产主数据变更'
                                : key === 'is_pii_data'
                                ? '个人敏感数据 (PII)'
                                : 'Agent / 接口高权凭证'}
                            </Text>
                            <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.65)', marginTop: 4 }}>
                              {desc}
                            </div>
                          </div>
                        </Space>
                      </Card>
                    </Col>
                  ))}
                </Row>
                <div style={{ marginTop: 20, textAlign: 'right' }}>
                  <Button
                    type="primary"
                    icon={<SafetyCertificateOutlined />}
                    onClick={() => navigate('/requirements/overview?tab=dmc')}
                  >
                    前往 DMC 技术预审工作台处理待审需求
                  </Button>
                </div>
              </Card>
            ),
          },
        ]}
      />
    </div>
  );
}
