import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Badge,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Spin,
  Steps,
  Tag,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import Table from '../../components/SortableTable';
import { ArrowLeftOutlined, LinkOutlined } from '@ant-design/icons';
import { useGoBack } from '../../utils/nav';
import AdjacentRecordNavigator from '../../components/AdjacentRecordNavigator';
import { useProcessTaskView } from '../../utils/processTaskView';
import { isRequesterOnly } from '../../components/menu';
import { canHandleTask, useAuthStore } from '../../stores/auth';
import dayjs from 'dayjs';
import { api } from '../../api/client';
import { ExampleAlert } from '../../components/ExampleTag';
import DocumentTypeHint from '../../components/DocumentTypeHint';
import RecordRelationCreateButton from '../../components/RecordRelationCreateButton';
import RecordRelationsPanel from '../../components/RecordRelationsPanel';
import ProcessActionButtons from '../../components/ProcessActionButtons';
import type {
  AllowedTransition,
  LinkedTicketBrief,
  Member,
  ProblemDetail as ProblemDetailData,
  ProcessStep,
  TicketRow,
} from '../../api/types';
import { PRIORITY_COLORS } from '../../api/types';
import { useRoleOptions } from '../../utils/roleOptions';
import { useT } from '../../i18n';
import { problemStatusBadge } from './Problems';

const fmt = (v?: string | null) => (v ? dayjs(v).format('YYYY-MM-DD HH:mm') : '-');

function stepStatus(s: ProcessStep): 'finish' | 'process' | 'wait' | 'error' {
  if (s.task_status === '已驳回') return 'error';
  if (s.task_status === '已完成') return 'finish';
  if (s.task_status === '待处理') return 'process';
  return 'wait';
}

/** 转已知错误/已解决时必须提供根因 */
const NEEDS_ROOT_CAUSE = new Set(['known_error', 'resolved']);

export default function ProblemDetail() {
  const { id } = useParams<{ id: string }>();
  const goBack = useGoBack();
  const user = useAuthStore((st) => st.user);
  const t = useT();

  /** 角色/组 code → 中文名（流程条处理人与知会人展示） */
  const { roleLabel } = useRoleOptions();

  const [detail, setDetail] = useState<ProblemDetailData | null>(null);
  const [loading, setLoading] = useState(true);

  // 状态流转 Modal（根因/规避）
  const [transition, setTransition] = useState<AllowedTransition | null>(null);
  const [transForm] = Form.useForm<{ root_cause: string; workaround?: string }>();
  const [transSaving, setTransSaving] = useState(false);

  // 关联工单 Modal
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkTicketId, setLinkTicketId] = useState<string | undefined>();
  const [linkSaving, setLinkSaving] = useState(false);
  const [ticketOptions, setTicketOptions] = useState<TicketRow[]>([]);
  const [ticketSearching, setTicketSearching] = useState(false);

  // 登记内容更正：当前处理人或未被查阅前的上游登记人均由后端统一裁决。
  const [editOpen, setEditOpen] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editForm] = Form.useForm<{ title: string; description: string; priority: string }>();

  // 完成流程步骤
  const [completingTask, setCompletingTask] = useState<ProcessStep | null>(null);
  const [taskComment, setTaskComment] = useState('');
  const [taskSaving, setTaskSaving] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const data = await api.get<ProblemDetailData>(`/problems/${id}`);
      setDetail(data);
    } catch {
      // 已统一提示
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);
  useProcessTaskView(detail?.process, user, load);

  const openTransition = (tr: AllowedTransition) => {
    if (!NEEDS_ROOT_CAUSE.has(tr.to)) {
      Modal.confirm({
        title: t('itsm.confirmAction', { name: tr.to_name }),
        onOk: async () => {
          await api.post(`/problems/${id}/transition`, { to: tr.to, fields: {} });
          message.success(t('itsm.actionOk'));
          void load();
        },
      });
      return;
    }
    transForm.resetFields();
    transForm.setFieldsValue({
      root_cause: detail?.root_cause ?? '',
      workaround: detail?.workaround ?? '',
    });
    setTransition(tr);
  };

  const submitTransition = async () => {
    if (!transition) return;
    const values = await transForm.validateFields();
    const fields: Record<string, unknown> = { root_cause: values.root_cause };
    if (values.workaround) fields.workaround = values.workaround;
    setTransSaving(true);
    try {
      await api.post(`/problems/${id}/transition`, { to: transition.to, fields });
      message.success(t('itsm.actionOk'));
      setTransition(null);
      void load();
    } catch {
      // 已统一提示
    } finally {
      setTransSaving(false);
    }
  };

  const searchTickets = (kw: string) => {
    setTicketSearching(true);
    api
      .getList<TicketRow>('/tickets', { page: 1, page_size: 20, q: kw || undefined })
      .then((res) => setTicketOptions(res.items))
      .catch(() => undefined)
      .finally(() => setTicketSearching(false));
  };

  const openLink = () => {
    setLinkTicketId(undefined);
    setLinkOpen(true);
    searchTickets('');
  };

  const openEdit = () => {
    if (!detail) return;
    editForm.setFieldsValue({
      title: detail.title,
      description: detail.description,
      priority: detail.priority,
    });
    setEditOpen(true);
  };

  const submitEdit = async () => {
    if (!detail) return;
    const values = await editForm.validateFields();
    setEditSaving(true);
    try {
      await api.patch(`/problems/${detail.id}`, values);
      message.success(t('common.saved'));
      setEditOpen(false);
      void load();
    } catch {
      // API client 已统一提示错误
    } finally {
      setEditSaving(false);
    }
  };

  const submitLink = async () => {
    if (!linkTicketId) {
      message.warning(t('itsm.problem.selectTicketToLink'));
      return;
    }
    setLinkSaving(true);
    try {
      await api.post(`/problems/${id}/link-ticket`, { ticket_id: linkTicketId });
      message.success(t('itsm.problem.ticketLinked'));
      setLinkOpen(false);
      void load();
    } catch {
      // 已统一提示
    } finally {
      setLinkSaving(false);
    }
  };

  // M29 确认/驳回（第 1 步专业线负责人）
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmHandler, setConfirmHandler] = useState<string | undefined>();
  const [confirmSaving, setConfirmSaving] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectSaving, setRejectSaving] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);

  const loadMembers = () => {
    if (members.length === 0) {
      api.getList<Member>('/members', { page: 1, page_size: 2000, scope: 'it' }).then((res) => setMembers(res.items)).catch(() => undefined);
    }
  };

  const submitConfirm = async () => {
    if (!confirmHandler) {
      message.warning(t('itsm.problem.handlerRequired'));
      return;
    }
    setConfirmSaving(true);
    try {
      await api.post(`/problems/${id}/confirm`, { handler_id: confirmHandler });
      message.success(t('itsm.problem.confirmed'));
      setConfirmOpen(false);
      void load();
    } catch {
      // 已统一提示
    } finally {
      setConfirmSaving(false);
    }
  };

  const submitReject = async () => {
    if (rejectReason.trim().length < 5) {
      message.warning(t('itsm.problem.rejectReasonRequired'));
      return;
    }
    setRejectSaving(true);
    try {
      await api.post(`/problems/${id}/reject-confirm`, { reason: rejectReason.trim() });
      message.success(t('itsm.problem.rejectedMsg'));
      setRejectOpen(false);
      setRejectReason('');
      void load();
    } catch {
      // 已统一提示
    } finally {
      setRejectSaving(false);
    }
  };

  const submitTaskComplete = async () => {
    if (!completingTask?.task_id) return;
    setTaskSaving(true);
    try {
      await api.post(`/process-tasks/${completingTask.task_id}/complete`, { comment: taskComment });
      message.success(t('itsm.stepDone'));
      setCompletingTask(null);
      setTaskComment('');
      void load();
    } catch {
      // 已统一提示
    } finally {
      setTaskSaving(false);
    }
  };

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" />
      </div>
    );
  }
  if (!detail) {
    return (
      <Card>
        <Typography.Text type="secondary">{t('itsm.problem.notFound')}</Typography.Text>
      </Card>
    );
  }

  /** 示例数据只读：隐藏关联工单/完成步骤等残余写入口（allowed_transitions 后端已置空） */
  const isExample = detail.is_example === true;
  const isStaff = !!user && !isRequesterOnly(user);
  const canCreateRemediationChange = !isExample && isStaff && detail.status !== 'closed';
  const process = detail.process;
  const currentProcessStep = process?.steps?.find((s) => s.seq === process.current_step_seq);

  const linkedColumns: ColumnsType<LinkedTicketBrief> = [
    {
      title: t('itsm.problem.ticketCode'),
      dataIndex: 'ticket_code',
      width: 160,
      onCell: () => ({ className: 'cell-nowrap' }),
      render: (v: string, r) => <Link to={`/itsm/tickets/${r.id}`}>{v}</Link>,
    },
    { title: t('itsm.f.title'), dataIndex: 'title', ellipsis: true },
    { title: t('common.status'), dataIndex: 'status', width: 140, render: (v?: string) => v || '-' },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {isExample && <ExampleAlert />}
      <DocumentTypeHint documentType="problem" />

      {/* 顶部标头 */}
      <Card className="bezel-card" bodyStyle={{ padding: '16px 20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <Space size="middle" wrap>
            <Button icon={<ArrowLeftOutlined />} onClick={() => goBack('/itsm/problems')}>
              {t('itsm.back')}
            </Button>
            <AdjacentRecordNavigator
              scope="problems"
              currentId={id}
              onNavigatePath={(nextId) => `/itsm/problems/${nextId}`}
            />
            <Typography.Title level={4} style={{ margin: 0, fontWeight: 700 }}>
              {detail.problem_code} · {detail.title}
            </Typography.Title>
            <Badge status={problemStatusBadge(detail.status)} text={detail.status_name || detail.status} />
            <Tag color={PRIORITY_COLORS[detail.priority]} className="priority-pill">{detail.priority}</Tag>
          </Space>
          <Space wrap>
            {detail.can_edit && <Button onClick={openEdit}>{t('common.edit')}</Button>}
            {canCreateRemediationChange && id && (
              <RecordRelationCreateButton
                sourceEntityType="problem"
                sourceId={id}
                relationType="remediated_by_change"
                onCreated={() => void load()}
              />
            )}
          </Space>
        </div>
      </Card>

      {/* 70/30 双栏驾驶舱 */}
      <div className="cockpit-shell">
        {/* 左侧 70% 主视窗 */}
        <div className="cockpit-shell__main">
          {/* 根因与规避方案（突出高亮治理区） */}
          <Card
            title={
              <Space size={8}>
                <span style={{ fontWeight: 600 }}>{t('itsm.problem.rootCauseCard')}</span>
                {detail.root_cause && <Tag color="green">已定位</Tag>}
              </Space>
            }
            size="small"
            className="bezel-card"
            style={{
              borderLeft: '4px solid #2563eb',
              background: detail.root_cause ? '#f8fafc' : '#ffffff',
            }}
          >
            <Descriptions column={1} size="small">
              <Descriptions.Item label={t('itsm.ticket.rootCause')}>
                {detail.root_cause ? (
                  <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap', fontWeight: 500, color: '#0f172a' }}>
                    {detail.root_cause}
                  </Typography.Paragraph>
                ) : (
                  <Typography.Text type="secondary">{t('itsm.problem.rootCauseHint')}</Typography.Text>
                )}
              </Descriptions.Item>
              <Descriptions.Item label={t('itsm.problem.workaround')}>
                {detail.workaround ? (
                  <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap', color: '#334155' }}>
                    {detail.workaround}
                  </Typography.Paragraph>
                ) : (
                  <Typography.Text type="secondary">{t('itsm.none')}</Typography.Text>
                )}
              </Descriptions.Item>
            </Descriptions>
          </Card>

          {/* 基本信息 */}
          <Card title={t('itsm.basicInfo')} size="small" className="bezel-card">
            <Descriptions column={2} size="small">
              <Descriptions.Item label={t('itsm.f.serviceItem')}>{detail.service_item_name ?? '-'}</Descriptions.Item>
              <Descriptions.Item label={t('itsm.problem.line')}>
                {detail.assigned_line ? t('itsm.problem.line.' + detail.assigned_line) : '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('itsm.f.owner')}>{detail.owner_name ?? '-'}</Descriptions.Item>
              <Descriptions.Item label={t('itsm.f.createdAt')} contentStyle={{ whiteSpace: 'nowrap' }}>{fmt(detail.created_at)}</Descriptions.Item>
              <Descriptions.Item label={t('itsm.problem.sourceTicket')}>
                {detail.source_ticket_id ? (
                  <Link to={`/itsm/tickets/${detail.source_ticket_id}`}>
                    {detail.linked_tickets.find((lt) => lt.id === detail.source_ticket_id)?.ticket_code ?? t('itsm.view')}
                  </Link>
                ) : (
                  '-'
                )}
              </Descriptions.Item>
              <Descriptions.Item label={t('itsm.f.description')} span={2}>
                <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                  {detail.description || '-'}
                </Typography.Paragraph>
              </Descriptions.Item>
            </Descriptions>
          </Card>

          {/* 关联工单 */}
          <Card
            title={t('itsm.problem.linkedTicketsCount', { n: detail.linked_tickets.length })}
            size="small"
            className="bezel-card"
            extra={
              !isExample && (
                <Button icon={<LinkOutlined />} onClick={openLink}>
                  {t('itsm.problem.linkTicket')}
                </Button>
              )
            }
          >
            <Table<LinkedTicketBrief>
              rowKey="id"
              size="small"
              columns={linkedColumns}
              dataSource={detail.linked_tickets}
              pagination={false}
              locale={{ emptyText: t('itsm.noLinkedTickets') }}
            />
          </Card>

          <RecordRelationsPanel entityType="problem" entityId={detail.id} />
        </div>

        {/* 右侧 360px 决策舱 */}
        <div className="cockpit-shell__sidecar">
          {/* Hero 流程推进操作区 */}
          <Card
            className="bezel-card cockpit-action-hero"
            title={<span style={{ fontWeight: 600 }}>流转推进</span>}
            size="small"
          >
            <Space direction="vertical" style={{ width: '100%' }} size={10}>
              <ProcessActionButtons
                step={currentProcessStep}
                disabled={isExample}
                onDone={() => void load()}
              />
              {detail.can_confirm && (
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button
                    type="primary"
                    style={{ flex: 1 }}
                    onClick={() => {
                      loadMembers();
                      setConfirmHandler(undefined);
                      setConfirmOpen(true);
                    }}
                  >
                    {t('itsm.problem.confirmBtn')}
                  </Button>
                  <Button
                    danger
                    onClick={() => {
                      setRejectReason('');
                      setRejectOpen(true);
                    }}
                  >
                    {t('itsm.problem.rejectBtn')}
                  </Button>
                </div>
              )}
              {(detail.allowed_transitions ?? []).map((tr) => (
                <Button key={tr.to} type="primary" block onClick={() => openTransition(tr)}>
                  {tr.to_name}
                </Button>
              ))}
            </Space>
          </Card>

          {/* RACI 协同责任人 */}
          <Card
            className="bezel-card"
            title={<span style={{ fontWeight: 600 }}>RACI 协同矩阵</span>}
            size="small"
          >
            <Descriptions column={1} size="small" className="cockpit-side-descriptions">
              <Descriptions.Item label={t('itsm.f.owner')}>{detail.owner_name ?? '-'}</Descriptions.Item>
              <Descriptions.Item label={t('itsm.problem.line')}>
                {detail.assigned_line ? t('itsm.problem.line.' + detail.assigned_line) : '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('itsm.f.serviceItem')}>{detail.service_item_name ?? '-'}</Descriptions.Item>
              <Descriptions.Item label={t('itsm.f.createdAt')}>{fmt(detail.created_at)}</Descriptions.Item>
            </Descriptions>
          </Card>

          {/* 垂直流程时间轴 */}
          {process && process.steps?.length > 0 && (
            <Card
              title={<span style={{ fontWeight: 600 }}>{t('itsm.processTitle', { name: process.definition_name })}</span>}
              size="small"
              className="bezel-card"
            >
              <Steps
                direction="vertical"
                size="small"
                current={Math.max(
                  process.steps.findIndex((s) => s.task_status === '待处理'),
                  0,
                )}
                items={process.steps.map((s) => ({
                  title: (
                    <Space size={4}>
                      <span style={{ fontWeight: 500 }}>{s.name}</span>
                      {s.node_type === 'approval' && <Tag color="gold">{t('comp.flow.approval')}</Tag>}
                    </Space>
                  ),
                  status: stepStatus(s),
                  description: (
                    <Space direction="vertical" size={2} style={{ marginTop: 2, marginBottom: 8 }}>
                      <span style={{ fontSize: 12, color: '#475569' }}>
                        {s.assignee_name ?? (s.default_role ? roleLabel(s.default_role) : '-')}
                        {s.autonomy_level ? ` · ${s.autonomy_level}` : ''}
                      </span>
                      {s.completed_at && <span style={{ fontSize: 11, color: '#94a3b8' }}>{fmt(s.completed_at)}</span>}
                      {s.task_status === '待处理' && s.task_id != null && !isExample && s.seq !== 1 &&
                        canHandleTask(user, s) && (
                        <Button
                          size="small"
                          type="link"
                          style={{ padding: 0 }}
                          onClick={() => {
                            setTaskComment('');
                            setCompletingTask(s);
                          }}
                        >
                          {t('itsm.completeStep')}
                        </Button>
                      )}
                    </Space>
                  ),
                }))}
              />
            </Card>
          )}
        </div>
      </div>

      {/* 状态流转 Modal：根因 + 规避 */}
      <Modal
        title={transition ? t('itsm.problem.transModalTitle', { name: transition.to_name }) : ''}
        open={!!transition}
        onOk={() => void submitTransition()}
        confirmLoading={transSaving}
        onCancel={() => setTransition(null)}
        destroyOnClose
      >
        <Form form={transForm} layout="vertical" preserve={false}>
          <Form.Item name="root_cause" label={t('itsm.ticket.rootCause')} rules={[{ required: true, message: t('itsm.problem.rootCauseRequired') }]}>
            <Input.TextArea rows={4} maxLength={2000} placeholder={t('itsm.problem.rootCausePlaceholder')} />
          </Form.Item>
          <Form.Item name="workaround" label={t('itsm.problem.workaroundOptional')}>
            <Input.TextArea rows={3} maxLength={2000} placeholder={t('itsm.problem.workaroundPlaceholder')} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={t('common.edit')}
        open={editOpen}
        onOk={() => void submitEdit()}
        confirmLoading={editSaving}
        onCancel={() => setEditOpen(false)}
        destroyOnClose
      >
        <Form form={editForm} layout="vertical" preserve={false}>
          <Form.Item name="title" label={t('itsm.f.title')} rules={[{ required: true, message: t('itsm.rule.title') }]}>
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item name="priority" label={t('itsm.f.priority')} rules={[{ required: true, message: t('itsm.rule.priority') }]}>
            <Select options={['P1', 'P2', 'P3', 'P4'].map((value) => ({ value, label: value }))} />
          </Form.Item>
          <Form.Item name="description" label={t('itsm.f.description')} rules={[{ required: true, message: t('itsm.rule.description') }]}>
            <Input.TextArea rows={5} maxLength={2000} />
          </Form.Item>
        </Form>
      </Modal>

      {/* 关联工单 Modal */}
      <Modal
        title={t('itsm.problem.linkTicket')}
        open={linkOpen}
        onOk={() => void submitLink()}
        confirmLoading={linkSaving}
        onCancel={() => setLinkOpen(false)}
        destroyOnClose
      >
        <Select
          style={{ width: '100%' }}
          showSearch
          filterOption={false}
          loading={ticketSearching}
          placeholder={t('itsm.problem.searchTicketPlaceholder')}
          value={linkTicketId}
          onChange={setLinkTicketId}
          onSearch={searchTickets}
          notFoundContent={ticketSearching ? <Spin size="small" /> : t('itsm.problem.noMatchTicket')}
          options={ticketOptions.map((t) => ({
            value: t.id,
            label: `${t.ticket_code} ${t.title}`,
          }))}
        />
      </Modal>

      {/* 完成流程步骤 Modal */}
      <Modal
        title={completingTask ? t('itsm.completeStepTitle', { name: completingTask.name }) : ''}
        open={!!completingTask}
        onOk={() => void submitTaskComplete()}
        confirmLoading={taskSaving}
        onCancel={() => setCompletingTask(null)}
        destroyOnClose
      >
        <Input.TextArea
          rows={3}
          maxLength={500}
          placeholder={t('itsm.taskCommentPlaceholder')}
          value={taskComment}
          onChange={(e) => setTaskComment(e.target.value)}
        />
      </Modal>
          <Modal
        title={t('itsm.problem.confirmTitle')}
        open={confirmOpen}
        confirmLoading={confirmSaving}
        onOk={() => void submitConfirm()}
        onCancel={() => setConfirmOpen(false)}
        destroyOnClose
      >
        <div style={{ marginBottom: 8 }}>{t('itsm.problem.handlerLabel')}</div>
        <Select
          showSearch
          optionFilterProp="label"
          style={{ width: '100%' }}
          placeholder={t('itsm.problem.handlerPlaceholder')}
          value={confirmHandler}
          onChange={setConfirmHandler}
          options={members.map((m) => ({
            value: m.id,
            label: m.department_name ? `${m.name}（${m.department_name}）` : m.name,
          }))}
        />
      </Modal>
      <Modal
        title={t('itsm.problem.rejectTitle')}
        open={rejectOpen}
        confirmLoading={rejectSaving}
        okButtonProps={{ danger: true }}
        onOk={() => void submitReject()}
        onCancel={() => setRejectOpen(false)}
        destroyOnClose
      >
        <div style={{ marginBottom: 8 }}>{t('itsm.problem.rejectReasonLabel')}</div>
        <Input.TextArea rows={3} maxLength={500} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)}
          placeholder={t('itsm.problem.rejectReasonPlaceholder')} />
      </Modal>
    </div>
  );
}
