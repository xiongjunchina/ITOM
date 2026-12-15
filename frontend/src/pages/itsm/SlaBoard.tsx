import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Badge,
  Button,
  Card,
  Col,
  Input,
  InputNumber,
  Progress,
  Row,
  Space,
  Switch,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import Table from '../../components/SortableTable';
import {
  AlertOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  SaveOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { api } from '../../api/client';
import { useAuthStore, hasAnyRole } from '../../stores/auth';
import { useT } from '../../i18n';
import type { SlaDashboard, SlaPolicy, TicketPriority } from '../../api/types';
import { PRIORITY_COLORS } from '../../api/types';

const PRIORITIES: TicketPriority[] = ['P1', 'P2', 'P3', 'P4'];

type WarningTicket = SlaDashboard['warning_tickets'][number];

/** P1-P4 优先级定义（M29）：四流程 × 四级，ITIL/ServiceNow 初稿，管理员可编辑 */
interface PriorityDef {
  flow_type: string;
  priority: TicketPriority;
  definition: string;
  examples: string | null;
}

const DEF_FLOWS = ['service_request', 'incident', 'change', 'problem'] as const;

function PriorityDefinitions({ isAdmin }: { isAdmin: boolean }) {
  const t = useT();
  const [defs, setDefs] = useState<PriorityDef[]>([]);
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .get<PriorityDef[]>('/sla/priority-definitions')
      .then((rows) => setDefs(rows ?? []))
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, []);

  const cell = (flow: string, priority: TicketPriority): PriorityDef => {
    const found = defs.find((d) => d.flow_type === flow && d.priority === priority);
    return found ?? { flow_type: flow, priority, definition: '', examples: '' };
  };

  const update = (flow: string, priority: TicketPriority, field: 'definition' | 'examples', value: string) => {
    setDefs((prev) => {
      const idx = prev.findIndex((d) => d.flow_type === flow && d.priority === priority);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], [field]: value };
        return next;
      }
      return [...prev, { flow_type: flow, priority, definition: '', examples: '', [field]: value }];
    });
    setDirty(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      await api.put('/sla/priority-definitions', defs.filter((d) => d.definition.trim()));
      message.success(t('itsm.sla.defSaved'));
      setDirty(false);
    } catch {
      // 已统一提示
    } finally {
      setSaving(false);
    }
  };

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card className="bezel-card" size="small">
        <Space style={{ width: '100%', justifyContent: 'space-between' }} wrap>
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>
            {t('itsm.sla.defHint')}
          </Typography.Text>
          {isAdmin && (
            <Button
              type="primary"
              icon={<SaveOutlined />}
              disabled={!dirty}
              loading={saving}
              onClick={() => void save()}
            >
              {t('itsm.sla.saveDef')}
            </Button>
          )}
        </Space>
      </Card>
      {DEF_FLOWS.map((flow) => (
        <Card
          key={flow}
          className="bezel-card"
          title={
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontWeight: 600, fontSize: 14, color: '#0f172a' }}>
                {t('itsm.sla.defCard.' + flow)}
              </span>
              <span style={{ fontSize: 12, color: '#94a3b8', fontWeight: 400 }}>
                （P1 - P4 优先级标准与典型场景）
              </span>
            </div>
          }
          size="small"
          loading={loading}
          bodyStyle={{ padding: 0 }}
        >
          <div className="sla-definition-table-wrapper">
            <div className="sla-definition-grid-header">
              <div className="sla-def-col-level">{t('itsm.sla.defColLevel')}</div>
              <div className="sla-def-col-def">{t('itsm.sla.defColDefinition')}</div>
              <div className="sla-def-col-examples">{t('itsm.sla.defColExamples')}</div>
            </div>
            <div className="sla-definition-grid-body">
              {PRIORITIES.map((p) => {
                const item = cell(flow, p);
                return (
                  <div key={p} className="sla-definition-grid-row">
                    <div className="sla-def-col-level">
                      <Tag
                        color={PRIORITY_COLORS[p]}
                        className="priority-pill"
                        style={{
                          fontWeight: 700,
                          fontSize: 13,
                          padding: '3px 12px',
                          borderRadius: 6,
                          letterSpacing: '0.02em',
                        }}
                      >
                        {p}
                      </Tag>
                    </div>
                    <div className="sla-def-col-def">
                      {isAdmin ? (
                        <Input.TextArea
                          autoSize={{ minRows: 2, maxRows: 6 }}
                          value={item.definition}
                          onChange={(e) => update(flow, p, 'definition', e.target.value)}
                          placeholder="请输入该优先级对应的具体业务影响与判定标准..."
                          style={{ fontSize: 13, lineHeight: 1.6, borderRadius: 6 }}
                        />
                      ) : (
                        <Typography.Paragraph
                          style={{
                            marginBottom: 0,
                            whiteSpace: 'pre-wrap',
                            fontSize: 13,
                            lineHeight: 1.65,
                            color: '#1e293b',
                            fontWeight: 450,
                          }}
                        >
                          {item.definition || '-'}
                        </Typography.Paragraph>
                      )}
                    </div>
                    <div className="sla-def-col-examples">
                      {isAdmin ? (
                        <Input.TextArea
                          autoSize={{ minRows: 2, maxRows: 6 }}
                          value={item.examples ?? ''}
                          onChange={(e) => update(flow, p, 'examples', e.target.value)}
                          placeholder="请输入典型场景或示例单据..."
                          style={{ fontSize: 13, lineHeight: 1.6, borderRadius: 6 }}
                        />
                      ) : (
                        <Typography.Text
                          type="secondary"
                          style={{
                            fontSize: 13,
                            lineHeight: 1.65,
                            color: '#475569',
                            display: 'block',
                          }}
                        >
                          {item.examples || '-'}
                        </Typography.Text>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </Card>
      ))}
    </Space>
  );
}

export default function SlaBoard() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const isAdmin = hasAnyRole(user, ['admin']);
  const t = useT();

  const [board, setBoard] = useState<SlaDashboard | null>(null);
  const [boardLoading, setBoardLoading] = useState(true);

  const [policies, setPolicies] = useState<SlaPolicy[]>([]);
  const [policyLoading, setPolicyLoading] = useState(false);
  const [policySaving, setPolicySaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const loadBoard = useCallback(async () => {
    setBoardLoading(true);
    try {
      const data = await api.get<SlaDashboard>('/sla/dashboard');
      setBoard(data);
    } catch {
      // 已统一提示
    } finally {
      setBoardLoading(false);
    }
  }, []);

  const loadPolicies = useCallback(async () => {
    setPolicyLoading(true);
    try {
      const data = await api.get<SlaPolicy[]>('/admin/sla-policies');
      setPolicies(data ?? []);
      setDirty(false);
    } catch {
      // 已统一提示
    } finally {
      setPolicyLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBoard();
    void loadPolicies();
  }, [loadBoard, loadPolicies]);

  const updatePolicy = (priority: TicketPriority, patch: Partial<SlaPolicy>) => {
    setPolicies((prev) => prev.map((p) => (p.priority === priority ? { ...p, ...patch } : p)));
    setDirty(true);
  };

  const savePolicies = async () => {
    setPolicySaving(true);
    try {
      await api.put(
        '/admin/sla-policies',
        policies.map((p) => ({
          priority: p.priority,
          response_minutes: p.response_minutes,
          resolution_hours: p.resolution_hours,
          active: p.active,
        })),
      );
      message.success(t('itsm.sla.policySaved'));
      setDirty(false);
      void loadBoard();
    } catch {
      // 已统一提示
    } finally {
      setPolicySaving(false);
    }
  };

  const warningColumns: ColumnsType<WarningTicket> = [
    {
      title: t('itsm.f.code'),
      dataIndex: 'ticket_code', width: 140,
      onCell: () => ({ className: 'cell-nowrap' }),
      render: (v: string) => (
        <span
          style={{
            fontFamily: 'var(--font-mono, monospace)',
            fontWeight: 600,
            color: '#2563eb',
          }}
        >
          {v}
        </span>
      ),
    },
    {
      title: t('itsm.f.title'),
      dataIndex: 'title', width: 360, ellipsis: true,
      render: (v: string) => <span style={{ fontWeight: 500, color: '#0f172a' }}>{v}</span>,
    },
    {
      title: t('itsm.f.priority'),
      dataIndex: 'priority',
      width: 90,
      render: (v: TicketPriority) => (
        <Tag color={PRIORITY_COLORS[v]} style={{ fontWeight: 600, borderRadius: 4 }}>
          {v}
        </Tag>
      ),
    },
    {
      title: t('common.status'),
      dataIndex: 'status',
      width: 110,
      render: (v: string) => <Badge status="processing" text={v} />,
    },
    {
      title: t('itsm.f.submittedAt'),
      dataIndex: 'submitted_at',
      width: 150,
      onCell: () => ({ className: 'cell-nowrap' }),
      render: (v: string) => (
        <span style={{ fontFamily: 'monospace', color: '#64748b', fontSize: 12 }}>
          {v ? dayjs(v).format('YYYY-MM-DD HH:mm') : '-'}
        </span>
      ),
    },
    {
      title: t('itsm.sla.resolutionTargetH'),
      dataIndex: 'sla_resolution_hours',
      width: 130,
      render: (v: number | null) =>
        v != null ? (
          <span style={{ fontFamily: 'monospace', color: '#dc2626', fontWeight: 600 }}>
            <ClockCircleOutlined style={{ marginRight: 4 }} />
            限时 {v}h
          </span>
        ) : (
          '-'
        ),
    },
  ];

  const policyColumns: ColumnsType<SlaPolicy> = [
    {
      title: t('itsm.f.priority'),
      dataIndex: 'priority',
      width: 100,
      render: (v: TicketPriority) => <Tag color={PRIORITY_COLORS[v]}>{v}</Tag>,
    },
    {
      title: t('itsm.sla.responseLimitMin'),
      dataIndex: 'response_minutes',
      width: 180,
      render: (v: number, r) =>
        isAdmin ? (
          <InputNumber
            min={1}
            value={v}
            onChange={(val) => updatePolicy(r.priority, { response_minutes: val ?? v })}
          />
        ) : (
          v
        ),
    },
    {
      title: t('itsm.sla.resolutionLimitH'),
      dataIndex: 'resolution_hours',
      width: 180,
      render: (v: number, r) =>
        isAdmin ? (
          <InputNumber
            min={1}
            value={v}
            onChange={(val) => updatePolicy(r.priority, { resolution_hours: val ?? v })}
          />
        ) : (
          v
        ),
    },
    {
      title: t('itsm.sla.enabled'),
      dataIndex: 'active',
      width: 100,
      render: (v: boolean, r) =>
        isAdmin ? (
          <Switch checked={v} onChange={(val) => updatePolicy(r.priority, { active: val })} />
        ) : (
          <Tag color={v ? 'green' : 'default'}>{v ? t('itsm.sla.enabled') : t('itsm.sla.disabled')}</Tag>
        ),
    },
  ];

  const boardTab = (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card
        className="bezel-card"
        title={
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
            <Space size={8}>
              <ThunderboltOutlined style={{ color: '#2563eb' }} />
              <span style={{ fontWeight: 600 }}>{t('itsm.sla.monthlyRate')}</span>
              {board?.month && (
                <Tag color="blue" style={{ borderRadius: 10, margin: 0, fontWeight: 500 }}>
                  {board.month}
                </Tag>
              )}
            </Space>
            <Typography.Text type="secondary" style={{ fontSize: 12, fontWeight: 'normal' }}>
              考核基线指标：全级 SLA 达成率目标 ≥ 95%
            </Typography.Text>
          </div>
        }
        loading={boardLoading}
      >
        <Row gutter={[16, 16]}>
          {PRIORITIES.map((p) => {
            const stat = board?.by_priority?.[p];
            const rate = stat?.rate;
            const isMet = rate != null && rate >= 95;
            const isWarning = rate != null && rate >= 90 && rate < 95;
            const isDanger = rate != null && rate < 90;
            const statusColor = isDanger ? '#ef4444' : isWarning ? '#f59e0b' : '#10b981';
            const priorityDesc =
              p === 'P1'
                ? '极高危紧急响应'
                : p === 'P2'
                ? '高优先级保障'
                : p === 'P3'
                ? '一般常规支持'
                : '低优咨询答疑';

            return (
              <Col xs={24} sm={12} lg={6} key={p}>
                <div
                  style={{
                    background: '#ffffff',
                    border: `1.5px solid ${isDanger ? '#fecaca' : isWarning ? '#fde68a' : '#e2e8f0'}`,
                    borderRadius: 12,
                    padding: '16px',
                    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.03)',
                    transition: 'all 0.2s ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                    <Space size={6}>
                      <Tag color={PRIORITY_COLORS[p]} style={{ fontWeight: 700, borderRadius: 4, margin: 0 }}>
                        {p}
                      </Tag>
                      <span style={{ fontSize: 12, fontWeight: 600, color: '#334155' }}>
                        {priorityDesc}
                      </span>
                    </Space>
                    {rate != null ? (
                      <Tag
                        color={isDanger ? 'error' : isWarning ? 'warning' : 'success'}
                        style={{ borderRadius: 10, margin: 0, fontWeight: 600 }}
                      >
                        {isMet ? '达标 95%+' : isWarning ? '临界预警' : '履约告警'}
                      </Tag>
                    ) : (
                      <Tag style={{ borderRadius: 10, margin: 0 }}>无样本</Tag>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 8 }}>
                    <span
                      style={{
                        fontSize: 28,
                        fontWeight: 800,
                        fontFamily: 'monospace',
                        color: statusColor,
                        lineHeight: 1,
                      }}
                    >
                      {rate != null ? `${rate}%` : '-'}
                    </span>
                    <span style={{ fontSize: 12, color: '#94a3b8' }}>
                      / 目标 95%
                    </span>
                  </div>

                  <Progress
                    percent={rate ?? 0}
                    showInfo={false}
                    size="small"
                    strokeColor={statusColor}
                    trailColor="#f1f5f9"
                    style={{ marginBottom: 10 }}
                  />

                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 12,
                      color: '#64748b',
                      borderTop: '1px solid #f1f5f9',
                      paddingTop: 8,
                    }}
                  >
                    <span>已解决: <strong style={{ color: '#0f172a' }}>{stat?.resolved ?? 0}</strong></span>
                    <span>按时达成: <strong style={{ color: statusColor }}>{stat?.met ?? 0}</strong></span>
                  </div>
                </div>
              </Col>
            );
          })}
        </Row>
      </Card>

      <Card
        className="bezel-card"
        title={
          <Space size={8}>
            <AlertOutlined style={{ color: '#ef4444' }} />
            <span style={{ fontWeight: 600 }}>{t('itsm.sla.warnCard')}</span>
            {board?.warning_tickets && board.warning_tickets.length > 0 ? (
              <Tag color="error" style={{ borderRadius: 10, fontWeight: 600 }}>
                {board.warning_tickets.length} 单紧迫预警
              </Tag>
            ) : (
              <Tag color="success" style={{ borderRadius: 10 }}>
                当前无超时预警
              </Tag>
            )}
          </Space>
        }
      >
        <Table<WarningTicket>
          rowKey="id"
          loading={boardLoading}
          columns={warningColumns}
          dataSource={board?.warning_tickets ?? []}
          pagination={false}
          sticky
          scroll={{ x: 980 }}
          onRow={(record) => ({
            onClick: () => navigate(`/itsm/tickets/${record.id}`),
            style: { cursor: 'pointer' },
          })}
          locale={{ emptyText: t('itsm.sla.noWarn') }}
        />
      </Card>

      <Card
        className="bezel-card"
        title={
          <Space size={8}>
            <CheckCircleOutlined style={{ color: '#10b981' }} />
            <span style={{ fontWeight: 600 }}>{t('itsm.sla.policyCard')}</span>
          </Space>
        }
        extra={
          isAdmin && (
            <Button
              type="primary"
              icon={<SaveOutlined />}
              disabled={!dirty}
              loading={policySaving}
              onClick={() => void savePolicies()}
            >
              {t('itsm.sla.savePolicy')}
            </Button>
          )
        }
      >
        <Table<SlaPolicy>
          rowKey="priority"
          loading={policyLoading}
          columns={policyColumns}
          dataSource={policies}
          pagination={false}
        />
      </Card>
    </Space>
  );

  return (
    <Tabs
      defaultActiveKey="board"
      items={[
        { key: 'board', label: t('itsm.sla.tabBoard'), children: boardTab },
        { key: 'definitions', label: t('itsm.sla.tabDefinitions'), children: <PriorityDefinitions isAdmin={isAdmin} /> },
      ]}
    />
  );
}
