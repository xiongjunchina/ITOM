import { useCallback, useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Form,
  Input,
  Modal,
  Rate,
  Radio,
  Row,
  Select,
  Space,
  Spin,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import { ArrowLeftOutlined, DownloadOutlined, EditOutlined, EyeOutlined, PaperClipOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { api } from '../../api/client';
import { ExampleAlert } from '../../components/ExampleTag';
import DocumentTypeHint from '../../components/DocumentTypeHint';
import RecordRelationCreateButton from '../../components/RecordRelationCreateButton';
import RecordRelationsPanel from '../../components/RecordRelationsPanel';
import ProcessActionButtons from '../../components/ProcessActionButtons';
import InvestmentPanel from '../../components/investment/InvestmentPanel';
import { canHandleTask, hasPermission, useAuthStore } from '../../stores/auth';
import { useRoleOptions } from '../../utils/roleOptions';
import AdjacentRecordNavigator from '../../components/AdjacentRecordNavigator';
import { useProcessTaskView } from '../../utils/processTaskView';
import { isRequesterOnly } from '../../components/menu';
import { useT } from '../../i18n';
import { useEnums } from '../../i18n/enums';
import type {
  AllowedTransition,
  AttachmentItem,
  MasterDataItem,
  Member,
  ProcessStep,
  TicketDetail as TicketDetailData,
  TicketType,
} from '../../api/types';
import { PRIORITY_COLORS, TICKET_TYPE_COLORS } from '../../api/types';

const fmt = (v?: string | null) => (v ? dayjs(v).format('YYYY-MM-DD HH:mm') : '-');

/** 工单类型 → 列表页（返回兜底：通知/直链打开无站内历史时使用） */
const TYPE_LIST_PATH: Record<TicketType, string> = {
  service_request: '/itsm/tickets',
  incident: '/itsm/incidents',
  change: '/itsm/changes',
};

function statusBadge(status: string): 'default' | 'success' | 'error' | 'warning' | 'processing' {
  if (status === 'closed' || status === 'cancelled') return 'default';
  if (status === 'resolved' || status === 'approved') return 'success';
  if (status === 'rejected') return 'error';
  if (status === 'paused' || status === 'pending_approval') return 'warning';
  return 'processing';
}

export default function TicketDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const t = useT();
  const et = useEnums();

  /** 角色/组 code → 中文名（流程条处理人与知会人展示） */
  const { roleLabel } = useRoleOptions();

  const [detail, setDetail] = useState<TicketDetailData | null>(null);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [attachmentUploading, setAttachmentUploading] = useState(false);
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // 状态流转 Modal
  const [transition, setTransition] = useState<AllowedTransition | null>(null);
  const [transForm] = Form.useForm();
  const [transSaving, setTransSaving] = useState(false);
  const [closureCodes, setClosureCodes] = useState<MasterDataItem[]>([]);

  // M28 主动关闭（登记人/admin）
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeReason, setCloseReason] = useState('');
  const [closeSaving, setCloseSaving] = useState(false);
  // 改派
  const [reassignOpen, setReassignOpen] = useState(false);
  const [reassignTo, setReassignTo] = useState<string | undefined>();
  const [reassignSaving, setReassignSaving] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);

  // 完成流程步骤
  const [completingTask, setCompletingTask] = useState<ProcessStep | null>(null);
  const [taskComment, setTaskComment] = useState('');
  const [taskSaving, setTaskSaving] = useState(false);
  const [implementationMode, setImplementationMode] = useState<'auto' | 'self' | 'member'>('self');
  const [implementationAssignee, setImplementationAssignee] = useState<string | undefined>();

  // 满意度
  const [rating, setRating] = useState(0);
  const [ratingTags, setRatingTags] = useState<string[]>([]);
  const [ratingComment, setRatingComment] = useState('');
  const [ratingSaving, setRatingSaving] = useState(false);

  // M3：升级为问题 / 沉淀为知识
  const [toKnowledgeSaving, setToKnowledgeSaving] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await api.get<TicketDetailData>(`/tickets/${id}`);
      setDetail(data);
      const attachmentResult = await api
        .getList<AttachmentItem>('/attachments', { entity_type: 'ticket', entity_id: id })
        .catch(() => ({ items: [], total: 0 }));
      setAttachments(attachmentResult.items);
    } catch (error) {
      // 客户端已弹出统一提示；详情卡片仍保留后端的业务错误，避免将已撤回
      // 单据误显示为从未存在或无权查看。
      if (isAxiosError(error)) {
        const body = error.response?.data as { error?: { message?: string } } | undefined;
        setLoadError(body?.error?.message || t('itsm.ticket.notFound'));
      } else {
        setLoadError(t('itsm.ticket.notFound'));
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  const uploadSupplementAttachment = async (file: File) => {
    if (!id) return;
    setAttachmentUploading(true);
    try {
      await api.upload<AttachmentItem>(`/attachments?entity_type=ticket&entity_id=${id}`, file);
      message.success(t('itsm.ticket.attachmentUploaded'));
      void load();
    } catch {
      // 已统一提示
    } finally {
      setAttachmentUploading(false);
    }
  };

  const handleAttachmentClick = async (attachment: AttachmentItem) => {
    const isImg = /\.(png|jpe?g|gif|webp|svg)$/i.test(attachment.filename);
    if (isImg) {
      setPreviewLoading(true);
      try {
        const blob = await api.getBlob(`/attachments/${attachment.id}/download`);
        const blobUrl = URL.createObjectURL(blob);
        setPreviewImage({ url: blobUrl, title: attachment.filename });
      } catch {
        void api.download(`/attachments/${attachment.id}/download`);
      } finally {
        setPreviewLoading(false);
      }
    } else {
      void api.download(`/attachments/${attachment.id}/download`);
    }
  };

  const closePreviewImage = () => {
    if (previewImage?.url) {
      URL.revokeObjectURL(previewImage.url);
    }
    setPreviewImage(null);
  };

  useEffect(() => {
    void load();
  }, [load]);
  useProcessTaskView(detail?.process, user, load);

  const loadMembers = () => {
    if (members.length === 0) {
      api
        .getList<Member>('/members', { page: 1, page_size: 2000, scope: 'it' })
        .then((res) => setMembers(res.items))
        .catch(() => undefined);
    }
  };

  const openTransition = (tr: AllowedTransition) => {
    const needsForm = tr.to === 'resolved' || tr.to === 'closed' || tr.to === 'approved' || tr.to === 'rejected';
    if (!needsForm) {
      Modal.confirm({
        title: t('itsm.confirmAction', { name: tr.to_name }),
        onOk: async () => {
          await api.post(`/tickets/${id}/transition`, { to: tr.to, fields: {} });
          message.success(t('itsm.actionOk'));
          void load();
        },
      });
      return;
    }
    if (tr.to === 'closed' && closureCodes.length === 0) {
      api
        .getList<MasterDataItem>('/admin/master-data', {
          category: 'closure_code',
          page: 1,
          page_size: 999,
        })
        .then((res) => setClosureCodes(res.items.filter((c) => c.active !== false)))
        .catch(() => undefined);
    }
    transForm.resetFields();
    setTransition(tr);
  };

  const submitTransition = async () => {
    if (!transition) return;
    const values = await transForm.validateFields();
    const fields: Record<string, unknown> = {};
    if (transition.to === 'resolved') {
      fields.solution = values.solution;
      if (values.root_cause) fields.root_cause = values.root_cause;
    } else if (transition.to === 'closed') {
      fields.closure_code = values.closure_code;
    } else if (transition.to === 'approved' || transition.to === 'rejected') {
      if (values.approval_comment) fields.approval_comment = values.approval_comment;
    }
    setTransSaving(true);
    try {
      await api.post(`/tickets/${id}/transition`, { to: transition.to, fields });
      message.success(t('itsm.actionOk'));
      setTransition(null);
      void load();
    } catch {
      // 已统一提示
    } finally {
      setTransSaving(false);
    }
  };

  const submitReassign = async () => {
    if (reassignTo == null) {
      message.warning(t('itsm.ticket.selectAssignee'));
      return;
    }
    setReassignSaving(true);
    try {
      await api.patch(`/tickets/${id}`, { assignee: reassignTo });
      message.success(t('itsm.ticket.assigneeUpdated'));
      setReassignOpen(false);
      void load();
    } catch {
      // 已统一提示
    } finally {
      setReassignSaving(false);
    }
  };

  const submitTaskComplete = async () => {
    if (!completingTask?.task_id) return;
    const payload: Record<string, string> = { comment: taskComment };
    if (isImplementationHandoff) {
      if (implementationMode === 'member' && !implementationAssignee) {
        message.warning(t('itsm.ticket.implementationAssigneeRequired'));
        return;
      }
      payload.implementation_mode = implementationMode;
      if (implementationMode === 'member' && implementationAssignee) {
        payload.implementation_assignee = implementationAssignee;
      }
    }
    setTaskSaving(true);
    try {
      await api.post(`/process-tasks/${completingTask.task_id}/complete`, payload);
      message.success(t('itsm.stepDone'));
      setCompletingTask(null);
      setTaskComment('');
      setImplementationAssignee(undefined);
      void load();
    } catch {
      // 已统一提示
    } finally {
      setTaskSaving(false);
    }
  };

  const isImplementationHandoff = Boolean(
    detail?.ticket_type === 'service_request'
      && completingTask?.task_id
      && detail.process?.steps?.[0]?.task_id === completingTask.task_id
      && detail.process.steps.length > 1
      && detail.process.steps[1]?.default_role !== 'requester',
  );

  const implementationSourceLabel = (source?: string | null) => {
    if (!source) return '-';
    const key = `itsm.ticket.implementationSource.${source}`;
    const translated = t(key);
    return translated === key ? source : translated;
  };

  const toKnowledge = async () => {
    setToKnowledgeSaving(true);
    try {
      const res = await api.post<{ article_id: string; article_code: string }>(
        `/tickets/${id}/to-knowledge`,
      );
      message.success(t('itsm.ticket.toKnowledgeOk', { code: res.article_code ?? '' }));
      navigate(`/itsm/knowledge/${res.article_id}`);
    } catch {
      // 已统一提示
    } finally {
      setToKnowledgeSaving(false);
    }
  };

  const submitRating = async () => {
    if (!rating) {
      message.warning(t('itsm.ticket.selectRating'));
      return;
    }
    setRatingSaving(true);
    try {
      await api.post(`/tickets/${id}/satisfaction`, {
        score: rating,
        tags: ratingTags,
        comment: ratingComment,
      });
      message.success(t('itsm.ticket.thanksRating'));
      void load();
    } catch {
      // 已统一提示
    } finally {
      setRatingSaving(false);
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
        <Alert type="warning" showIcon message={loadError || t('itsm.ticket.notFound')} />
      </Card>
    );
  }

  /** 示例数据只读：隐藏改派/升级/沉淀/满意度等残余写入口（allowed_transitions 后端已置空） */
  const isExample = detail.is_example === true;
  const isChange = detail.ticket_type === 'change';
  const isSubmitter = !!user && !!detail.submitter && detail.submitter === user.id;
  const canRate = !isExample && detail.status === 'closed' && isSubmitter && detail.satisfaction == null;
  const process = detail.process;
  const currentProcessStep = process?.steps?.find((s) => s.seq === process.current_step_seq);
  // 业务门户（业务用户 / BDO）不展示 IT 内部的关联单据创建入口。
  const isStaff = !!user && !isRequesterOnly(user);
  const canCreateRelated = !isExample && isStaff && detail.status !== 'closed';
  const canUpgradeIncident = canCreateRelated && detail.ticket_type === 'service_request';
  const canCreateRootCauseProblem = canCreateRelated && (detail.ticket_type === 'service_request' || detail.ticket_type === 'incident');
  const canCreateRemediationChange = canCreateRelated && detail.ticket_type === 'incident';
  const canToKnowledge =
    !isExample && (detail.status === 'resolved' || detail.status === 'closed') && hasPermission(user, 'knowledge', 'create');

  // ---------- 70/30 双栏驾驶舱架构 ----------
  const renderActionRail = () => (
    <aside style={{ position: 'sticky', top: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* 1. 核心行动区 (Hero Action Card) */}
      <Card
        size="small"
        className="bezel-card"
        title={
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 600, fontSize: 13 }}>流转协同决策舱</span>
            <Badge status={statusBadge(detail.status)} text={detail.status_name || detail.status} />
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* 首要流转动作 */}
          {(detail.allowed_transitions ?? []).length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {(detail.allowed_transitions ?? []).map((tr) => (
                <Button
                  key={tr.to}
                  type={tr.to === 'rejected' ? 'default' : 'primary'}
                  danger={tr.to === 'rejected'}
                  size="middle"
                  style={{ width: '100%', height: 38, fontWeight: 600 }}
                  onClick={() => openTransition(tr)}
                >
                  {tr.to_name}
                </Button>
              ))}
            </div>
          )}

          {/* 流程驱动推进 */}
          {currentProcessStep && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <ProcessActionButtons
                step={currentProcessStep}
                disabled={isExample}
                onDone={() => void load()}
              />
            </div>
          )}

          {/* 次级操作动作组 */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
            {canUpgradeIncident && id && (
              <RecordRelationCreateButton sourceEntityType="ticket" sourceId={id} relationType="upgraded_to_incident" onCreated={() => void load()} />
            )}
            {canCreateRootCauseProblem && id && (
              <RecordRelationCreateButton sourceEntityType="ticket" sourceId={id} relationType="root_cause_of" onCreated={() => void load()} />
            )}
            {canCreateRemediationChange && id && (
              <RecordRelationCreateButton sourceEntityType="ticket" sourceId={id} relationType="remediated_by_change" onCreated={() => void load()} />
            )}
            {canToKnowledge && (
              <Button size="small" loading={toKnowledgeSaving} onClick={() => void toKnowledge()}>
                {t('itsm.ticket.toKnowledge')}
              </Button>
            )}
            {detail.can_close && (
              <Button
                size="small"
                danger
                onClick={() => {
                  setCloseReason('');
                  setCloseOpen(true);
                }}
              >
                {t('itsm.ticket.closeTitle')}
              </Button>
            )}
          </div>

          {/* 满意度评价 */}
          {canRate && (
            <div
              role="group"
              aria-label={t('itsm.ticket.ratingCard')}
              style={{
                marginTop: 8,
                padding: '12px',
                background: '#f8fafc',
                borderRadius: 8,
                border: '1px solid #e2e8f0',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <Typography.Text strong style={{ fontSize: 13 }}>{t('itsm.ticket.ratingCard')}</Typography.Text>
              <Rate value={rating} onChange={setRating} />
              <Select
                mode="tags"
                value={ratingTags}
                onChange={(values) => setRatingTags(values.slice(0, 5))}
                tokenSeparators={[',', '，']}
                placeholder={t('itsm.ticket.ratingTagsPlaceholder')}
                style={{ width: '100%' }}
                options={[
                  t('itsm.ticket.ratingTagResponsive'),
                  t('itsm.ticket.ratingTagProfessional'),
                  t('itsm.ticket.ratingTagClear'),
                ].map((value) => ({ value, label: value }))}
              />
              <Input.TextArea
                value={ratingComment}
                onChange={(event) => setRatingComment(event.target.value)}
                maxLength={500}
                autoSize={{ minRows: 2, maxRows: 3 }}
                placeholder={t('itsm.ticket.ratingCommentPlaceholder')}
              />
              <Button type="primary" loading={ratingSaving} onClick={() => void submitRating()}>
                {t('itsm.ticket.submitRating')}
              </Button>
            </div>
          )}
        </div>
      </Card>

      {/* 2. SLA 履约罗盘 */}
      <Card size="small" className="bezel-card" title="SLA 履约罗盘">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12 }}>
          {/* 响应 SLA */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ color: '#64748b' }}>响应 SLA 目标</span>
            <span className="font-mono" style={{ fontWeight: 600 }}>
              {detail.sla_response_min != null ? t('itsm.unit.minutes', { n: detail.sla_response_min }) : '-'}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ color: '#64748b' }}>实际响应时间</span>
            <Space size={6}>
              <span className="font-mono">{detail.actual_response_min != null ? t('itsm.unit.minutes', { n: detail.actual_response_min }) : '-'}</span>
              {detail.sla_response_met === true && <Tag color="green" style={{ margin: 0 }}>{t('itsm.sla.met')}</Tag>}
              {detail.sla_response_met === false && <Tag color="red" style={{ margin: 0 }}>{t('itsm.sla.overdue')}</Tag>}
            </Space>
          </div>

          <div style={{ borderTop: '1px solid #f1f5f9', margin: '2px 0' }} />

          {/* 解决 SLA */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ color: '#64748b' }}>解决 SLA 目标</span>
            <span className="font-mono" style={{ fontWeight: 600 }}>
              {detail.sla_resolution_hours != null ? t('itsm.unit.hours', { n: detail.sla_resolution_hours }) : '-'}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ color: '#64748b' }}>实际解决时间</span>
            <Space size={6}>
              <span className="font-mono">{detail.actual_resolution_hours != null ? t('itsm.unit.hours', { n: detail.actual_resolution_hours }) : '-'}</span>
              {detail.sla_resolution_met === true && <Tag color="green" style={{ margin: 0 }}>{t('itsm.sla.met')}</Tag>}
              {detail.sla_resolution_met === false && <Tag color="red" style={{ margin: 0 }}>{t('itsm.sla.overdue')}</Tag>}
              {detail.sla_resolution_met == null && detail.sla_warned && <Tag color="orange" style={{ margin: 0 }}>{t('itsm.sla.due')}</Tag>}
            </Space>
          </div>

          <div style={{ borderTop: '1px solid #f1f5f9', margin: '2px 0' }} />

          {/* 质量指标 */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ color: '#64748b' }}>首次解决 (FTF)</span>
            <span>{detail.first_time_fix == null ? '-' : detail.first_time_fix ? '达成' : '未达成'}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ color: '#64748b' }}>重开次数</span>
            <span className="font-mono" style={{ color: (detail.reopen_count ?? 0) > 0 ? '#ef4444' : '#64748b' }}>
              {detail.reopen_count ?? 0} 次
            </span>
          </div>
        </div>
      </Card>

      {/* 3. RACI 协同矩阵 */}
      <Card size="small" className="bezel-card" title="RACI 协同角色">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: '#64748b' }}>提报人 (Accountable)</span>
            <span style={{ fontWeight: 600 }}>{detail.submitter_name ?? '-'}{detail.submitter_dept ? ` (${detail.submitter_dept})` : ''}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ color: '#64748b' }}>责任人 (Responsible)</span>
            <Space size={4}>
              <span style={{ fontWeight: 600, color: '#2563eb' }}>{detail.assignee_name ?? '-'}</span>
              {!isExample && detail.can_edit !== false && (
                <Button
                  type="link"
                  size="small"
                  style={{ padding: 0, fontSize: 12 }}
                  icon={<EditOutlined />}
                  onClick={() => {
                    loadMembers();
                    setReassignTo(detail.assignee ?? undefined);
                    setReassignOpen(true);
                  }}
                >
                  {t('itsm.ticket.reassign')}
                </Button>
              )}
            </Space>
          </div>
          {detail.ticket_type === 'service_request' && (
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#64748b' }}>实施人 (Consulted)</span>
              <span>{detail.implementation_assignee_name ?? '-'}</span>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: '#64748b' }}>服务台产线</span>
            <span>{detail.service_line ?? '-'}</span>
          </div>
        </div>
      </Card>

      {/* 4. 流程推进时间轴 */}
      {process && process.steps?.length > 0 && (
        <Card size="small" className="bezel-card" title={t('itsm.processTitle', { name: process.definition_name })}>
          <div className="cockpit-timeline">
            {process.steps.map((s) => {
              const isDone = s.task_status === '已完成';
              const isCurrent = s.task_status === '待处理';
              return (
                <div key={s.seq} className="cockpit-timeline__item">
                  <span className={`cockpit-timeline__dot ${isDone ? 'cockpit-timeline__dot--finish' : isCurrent ? 'cockpit-timeline__dot--active' : ''}`} />
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontWeight: 600, color: '#0f172a' }}>{s.name}</span>
                      {s.node_type === 'approval' && <Tag color="gold" style={{ fontSize: 10, margin: 0 }}>{t('comp.flow.approval')}</Tag>}
                    </div>
                    <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                      {s.assignee_name ?? (s.default_role ? roleLabel(s.default_role) : '-')}
                      {s.completed_at ? ` · ${fmt(s.completed_at)}` : ''}
                    </div>
                    {isCurrent && s.task_id != null && !isExample && canHandleTask(user, s) && (
                      <Button
                        size="small"
                        type="link"
                        style={{ padding: 0, fontSize: 12, marginTop: 2 }}
                        onClick={() => {
                          setTaskComment('');
                          const firstStep = detail.process?.steps?.[0];
                          const nextStep = detail.process?.steps?.[1];
                          if (
                            detail.ticket_type === 'service_request'
                            && firstStep?.task_id === s.task_id
                            && nextStep
                            && nextStep.default_role !== 'requester'
                          ) {
                            loadMembers();
                            setImplementationMode(user?.person_id ? 'self' : 'auto');
                            setImplementationAssignee(undefined);
                          }
                          setCompletingTask(s);
                        }}
                      >
                        {t('itsm.completeStep')}
                      </Button>
                    )}
                  </div>
                  <Tag color={isDone ? 'success' : isCurrent ? 'processing' : 'default'} style={{ margin: 0, fontSize: 10 }}>
                    {isDone ? '已完成' : isCurrent ? '处理中' : '等待'}
                  </Tag>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </aside>
  );

  const factsTab = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* 工单基本信息 */}
      <Card title={t('itsm.basicInfo')} size="small" className="bezel-card">
        <Descriptions column={2} size="small" bordered>
          <Descriptions.Item label={t('itsm.f.serviceItem')}>{detail.service_item_name ?? '-'}</Descriptions.Item>
          <Descriptions.Item label={t('itsm.ticket.serviceLine')}>{detail.service_line ?? '-'}</Descriptions.Item>
          <Descriptions.Item label={t('itsm.f.submitter')}>
            {detail.submitter_name ?? '-'}
            {detail.submitter_dept ? `（${detail.submitter_dept}）` : ''}
          </Descriptions.Item>
          <Descriptions.Item label={t('itsm.f.assignee')}>
            {detail.assignee_name ?? '-'}
          </Descriptions.Item>
          {detail.ticket_type === 'service_request' && (
            <Descriptions.Item label={t('itsm.ticket.implementationAssignee')}>
              {detail.implementation_assignee_name ?? (
                detail.implementation_source === 'manual_queue'
                  ? t('itsm.ticket.implementationSource.manual_queue')
                  : detail.implementation_source === 'step_default'
                    ? t('itsm.ticket.implementationSource.step_default')
                    : '-'
              )}
              {detail.implementation_source && (
                <Typography.Text type="secondary" style={{ marginLeft: 8 }}>
                  （{implementationSourceLabel(detail.implementation_source)}
                  {detail.implementation_rule_name ? ` · ${detail.implementation_rule_name}` : ''}）
                </Typography.Text>
              )}
            </Descriptions.Item>
          )}
          <Descriptions.Item label={t('itsm.f.submittedAt')} contentStyle={{ whiteSpace: 'nowrap' }}>{fmt(detail.submitted_at)}</Descriptions.Item>
          <Descriptions.Item label={t('itsm.ticket.firstResponse')} contentStyle={{ whiteSpace: 'nowrap' }}>{fmt(detail.first_response_at)}</Descriptions.Item>
          <Descriptions.Item label={t('itsm.ticket.acceptedAt')} contentStyle={{ whiteSpace: 'nowrap' }}>{fmt(detail.accepted_at)}</Descriptions.Item>
          <Descriptions.Item label={t('itsm.ticket.resolvedAt')} contentStyle={{ whiteSpace: 'nowrap' }}>{fmt(detail.resolved_at)}</Descriptions.Item>
          <Descriptions.Item label={t('itsm.ticket.confirmationDueAt')} contentStyle={{ whiteSpace: 'nowrap' }}>{fmt(detail.confirmation_due_at)}</Descriptions.Item>
          <Descriptions.Item label={t('itsm.ticket.closedAt')} contentStyle={{ whiteSpace: 'nowrap' }}>{fmt(detail.closed_at)}</Descriptions.Item>
          <Descriptions.Item label={t('itsm.ticket.reopenCount')}>{detail.reopen_count ?? 0}</Descriptions.Item>
          <Descriptions.Item label={t('itsm.ticket.firstTimeFix')}>
            {detail.first_time_fix == null ? '-' : detail.first_time_fix ? t('common.yes') : t('common.no')}
          </Descriptions.Item>
          <Descriptions.Item label={t('itsm.ticket.pausedDuration')}>
            {detail.paused_minutes != null ? t('itsm.unit.minutes', { n: detail.paused_minutes }) : '-'}
          </Descriptions.Item>
          <Descriptions.Item label={t('itsm.ticket.satisfaction')}>
            {detail.satisfaction != null ? (
              <Space direction="vertical" size={4}>
                <Rate disabled value={detail.satisfaction} />
                {!!detail.satisfaction_detail?.tags?.length && (
                  <Space size={4} wrap>
                    {detail.satisfaction_detail.tags.map((tag) => <Tag key={tag}>{tag}</Tag>)}
                  </Space>
                )}
                {detail.satisfaction_detail?.comment && (
                  <Typography.Text type="secondary">{detail.satisfaction_detail.comment}</Typography.Text>
                )}
              </Space>
            ) : '-'}
          </Descriptions.Item>
          <Descriptions.Item label={t('itsm.f.description')} span={2}>
            <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
              {detail.description || '-'}
            </Typography.Paragraph>
          </Descriptions.Item>
          {detail.other_info && (
            <Descriptions.Item label={t('itsm.ticket.otherInfo')} span={2}>
              <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                {detail.other_info}
              </Typography.Paragraph>
            </Descriptions.Item>
          )}
          {detail.remarks && (
            <Descriptions.Item label={t('common.remark')} span={2}>
              {detail.remarks}
            </Descriptions.Item>
          )}
          {detail.closure_code && (
            <Descriptions.Item label={t('itsm.ticket.closureCode')} span={2}>
              {detail.closure_code}
            </Descriptions.Item>
          )}
        </Descriptions>
      </Card>

      {/* 附件与现场截图 */}
      <Card
        title={
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>
              {t('itsm.ticket.attachments')} ({attachments.length})
            </span>
            {!isExample && detail.status !== 'closed' && detail.status !== 'rejected' && detail.can_edit !== false && (
              <Upload
                multiple
                showUploadList={false}
                beforeUpload={(file) => {
                  void uploadSupplementAttachment(file);
                  return Upload.LIST_IGNORE;
                }}
                accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"
              >
                <Button size="small" icon={<PaperClipOutlined />} loading={attachmentUploading}>
                  {t('itsm.ticket.uploadSupplementAttachment')}
                </Button>
              </Upload>
            )}
          </div>
        }
        size="small"
        className="bezel-card"
      >
        {attachments.length === 0 ? (
          <Typography.Text type="secondary">{t('itsm.ticket.noAttachments')}</Typography.Text>
        ) : (
          <Space wrap size={[8, 8]}>
            {attachments.map((attachment) => {
              const isImg = /\.(png|jpe?g|gif|webp|svg)$/i.test(attachment.filename);
              return (
                <Tag
                  key={attachment.id}
                  style={{
                    padding: '4px 10px',
                    fontSize: 13,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    borderRadius: 6,
                  }}
                  onClick={() => void handleAttachmentClick(attachment)}
                  icon={isImg ? <EyeOutlined style={{ color: '#2563eb' }} /> : <PaperClipOutlined />}
                >
                  <span style={{ maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {attachment.filename}
                  </span>
                  <span style={{ color: '#94a3b8', fontSize: 11 }}>
                    ({Math.max(1, Math.ceil(attachment.size / 1024))} KB)
                  </span>
                  <DownloadOutlined
                    style={{ marginLeft: 4, color: '#64748b' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      void api.download(`/attachments/${attachment.id}/download`);
                    }}
                    title={t('common.download')}
                  />
                </Tag>
              );
            })}
          </Space>
        )}
      </Card>

      {/* 变更专属信息 */}
      {isChange && (
        <Card title={t('itsm.ticket.changeInfo')} size="small" className="bezel-card">
          <Descriptions column={2} size="small" bordered>
            <Descriptions.Item label={t('itsm.ticket.changeType')}>{detail.change_type ? et.changeType(detail.change_type) : '-'}</Descriptions.Item>
            <Descriptions.Item label={t('itsm.ticket.riskLevel')}>{detail.risk_level ? et.riskGrade(detail.risk_level) : '-'}</Descriptions.Item>
            <Descriptions.Item label={t('itsm.ticket.plannedStart')} contentStyle={{ whiteSpace: 'nowrap' }}>{fmt(detail.planned_start_at)}</Descriptions.Item>
            <Descriptions.Item label={t('itsm.ticket.plannedEnd')} contentStyle={{ whiteSpace: 'nowrap' }}>{fmt(detail.planned_end_at)}</Descriptions.Item>
            <Descriptions.Item label={t('itsm.ticket.changeReason')} span={2}>
              {detail.change_reason ?? '-'}
            </Descriptions.Item>
            <Descriptions.Item label={t('itsm.ticket.rollbackPlan')} span={2}>
              {detail.rollback_plan ?? '-'}
            </Descriptions.Item>
            <Descriptions.Item label={t('itsm.ticket.implementationPlan')} span={2}>
              {detail.implementation_plan ?? '-'}
            </Descriptions.Item>
            <Descriptions.Item label={t('itsm.ticket.approvedAt')} contentStyle={{ whiteSpace: 'nowrap' }}>{fmt(detail.approved_at)}</Descriptions.Item>
            <Descriptions.Item label={t('itsm.ticket.approvalComment')}>{detail.approval_comment ?? '-'}</Descriptions.Item>
          </Descriptions>
        </Card>
      )}

      {/* 根因与解决方案 */}
      {(detail.solution || detail.root_cause) && (
        <Card title={t('itsm.ticket.solutionRootCause')} size="small" className="bezel-card">
          <Descriptions column={1} size="small" bordered>
            {detail.solution && (
              <Descriptions.Item label={t('itsm.ticket.solution')}>
                <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                  {detail.solution}
                </Typography.Paragraph>
              </Descriptions.Item>
            )}
            {detail.root_cause && (
              <Descriptions.Item label={t('itsm.ticket.rootCause')}>
                <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                  {detail.root_cause}
                </Typography.Paragraph>
              </Descriptions.Item>
            )}
          </Descriptions>
        </Card>
      )}
    </div>
  );

  const relationsTab = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <RecordRelationsPanel entityType="ticket" entityId={detail.id} />
    </div>
  );

  const costTab = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <InvestmentPanel
        subjectType="ticket"
        subjectId={detail.id}
        lifecycleStage="run"
        readOnly={isExample}
      />
    </div>
  );

  return (
    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 16 }}>
      {isExample && <ExampleAlert />}
      <DocumentTypeHint documentType={detail.ticket_type as TicketType} />

      {/* 顶部轻量业务横幅 */}
      <Card size="small" className="bezel-card">
        <Space style={{ width: '100%', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <Space size="middle" wrap>
            <Button icon={<ArrowLeftOutlined />} onClick={() => navigate(TYPE_LIST_PATH[detail.ticket_type as TicketType] ?? '/itsm/tickets')}>
              {t('itsm.back')}
            </Button>
            <AdjacentRecordNavigator
              scope="tickets"
              currentId={id}
              onNavigatePath={(nextId) => `/itsm/tickets/${nextId}`}
            />
            <Tag color="geekblue" style={{ fontSize: 13, padding: '2px 8px', fontWeight: 600 }}>
              {detail.ticket_code}
            </Tag>
            <Typography.Title level={4} style={{ margin: 0, display: 'inline-block' }}>
              {detail.title}
            </Typography.Title>
            <Badge status={statusBadge(detail.status)} text={detail.status_name || detail.status} />
            <Tag color={PRIORITY_COLORS[detail.priority]} className="priority-pill">{detail.priority}</Tag>
            <Tag color={TICKET_TYPE_COLORS[detail.ticket_type as TicketType]}>
              {et.ticketType(detail.ticket_type)}
            </Tag>
          </Space>
          <Space size={8}>
            <span style={{ fontSize: 12, color: '#64748b' }}>服务项：{detail.service_item_name ?? '-'}</span>
          </Space>
        </Space>
      </Card>

      {/* 双栏协同驾驶舱 */}
      <Row gutter={[20, 20]} className="cockpit-shell">
        <Col xs={24} xl={16} xxl={17} className="cockpit-main">
          <Tabs
            defaultActiveKey="facts"
            items={[
              { key: 'facts', label: '工单事实与详情', children: factsTab },
              { key: 'relations', label: '关联单据与流转', children: relationsTab },
              { key: 'cost', label: '运营投入台账', children: costTab },
            ]}
          />
        </Col>
        <Col xs={24} xl={8} xxl={7} className="cockpit-rail">
          {renderActionRail()}
        </Col>
      </Row>
      {/* 状态流转 Modal */}
      <Modal
        title={transition ? `${transition.to_name}` : ''}
        open={!!transition}
        onOk={() => void submitTransition()}
        confirmLoading={transSaving}
        onCancel={() => setTransition(null)}
        destroyOnClose
      >
        <Form form={transForm} layout="vertical" preserve={false}>
          {transition?.to === 'resolved' && (
            <>
              <Form.Item
                name="solution"
                label={t('itsm.ticket.solution')}
                rules={[{ required: true, message: t('itsm.ticket.solutionRequired') }]}
              >
                <Input.TextArea rows={4} maxLength={2000} />
              </Form.Item>
              <Form.Item name="root_cause" label={t('itsm.ticket.rootCauseOptional')}>
                <Input.TextArea rows={3} maxLength={2000} />
              </Form.Item>
            </>
          )}
          {transition?.to === 'closed' && (
            <Form.Item
              name="closure_code"
              label={t('itsm.ticket.closureCode')}
              rules={[{ required: true, message: t('itsm.ticket.closureCodeRequired') }]}
            >
              <Select
                placeholder={t('itsm.ticket.closureCodePlaceholder')}
                options={closureCodes.map((c) => ({ value: c.code, label: c.name }))}
              />
            </Form.Item>
          )}
          {(transition?.to === 'approved' || transition?.to === 'rejected') && (
            <Form.Item name="approval_comment" label={t('itsm.ticket.approvalComment')}>
              <Input.TextArea rows={3} maxLength={1000} />
            </Form.Item>
          )}
        </Form>
      </Modal>

      {/* 改派 Modal */}
      <Modal
        title={t('itsm.ticket.reassignTitle')}
        open={reassignOpen}
        onOk={() => void submitReassign()}
        confirmLoading={reassignSaving}
        onCancel={() => setReassignOpen(false)}
        destroyOnClose
      >
        <Select
          style={{ width: '100%' }}
          showSearch
          optionFilterProp="label"
          placeholder={t('itsm.ticket.reassignPlaceholder')}
          value={reassignTo}
          onChange={setReassignTo}
          options={members.map((m) => ({
            value: m.id,
            label: m.department_name ? `${m.name}（${m.department_name}）` : m.name,
          }))}
        />
      </Modal>

      {/* 完成流程步骤 Modal */}
      <Modal
        title={completingTask ? t('itsm.completeStepTitle', { name: completingTask.name }) : ''}
        open={!!completingTask}
        onOk={() => void submitTaskComplete()}
        confirmLoading={taskSaving}
        onCancel={() => {
          setCompletingTask(null);
          setImplementationAssignee(undefined);
        }}
        destroyOnClose
      >
        {isImplementationHandoff && (
          <>
            <Alert
              type="info"
              showIcon
              message={t('itsm.ticket.implementationHandoffHint')}
              style={{ marginBottom: 16 }}
            />
            <Form layout="vertical">
              <Form.Item label={t('itsm.ticket.implementationArrangement')}>
                <Radio.Group
                  value={implementationMode}
                  onChange={(event) => {
                    setImplementationMode(event.target.value);
                    if (event.target.value !== 'member') setImplementationAssignee(undefined);
                  }}
                >
                  <Space direction="vertical">
                    <Radio value="self">{t('itsm.ticket.implementationSelf')}</Radio>
                    <Radio value="member">{t('itsm.ticket.implementationMember')}</Radio>
                    <Radio value="auto">{t('itsm.ticket.implementationAuto')}</Radio>
                  </Space>
                </Radio.Group>
              </Form.Item>
              {implementationMode === 'member' && (
                <Form.Item label={t('itsm.ticket.implementationAssignee')} required>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    value={implementationAssignee}
                    onChange={setImplementationAssignee}
                    placeholder={t('itsm.ticket.implementationAssigneePlaceholder')}
                    options={members.map((member) => ({
                      value: member.id,
                      label: member.department_name ? `${member.name}（${member.department_name}）` : member.name,
                    }))}
                  />
                </Form.Item>
              )}
            </Form>
          </>
        )}
        <Input.TextArea
          rows={3}
          maxLength={500}
          placeholder={t('itsm.taskCommentPlaceholder')}
          value={taskComment}
          onChange={(e) => setTaskComment(e.target.value)}
        />
      </Modal>
          <Modal
        title={`${t('itsm.ticket.closeTitle')} · ${detail.ticket_code}`}
        open={closeOpen}
        confirmLoading={closeSaving}
        okButtonProps={{ danger: true }}
        onOk={async () => {
          if (closeReason.trim().length < 5) {
            message.warning(t('itsm.ticket.closeReasonRequired'));
            return;
          }
          setCloseSaving(true);
          try {
            await api.post(`/tickets/${id}/close`, { reason: closeReason.trim() });
            message.success(t('itsm.ticket.closedMsg'));
            setCloseOpen(false);
            void load();
          } catch {
            // 已统一提示
          } finally {
            setCloseSaving(false);
          }
        }}
        onCancel={() => setCloseOpen(false)}
        destroyOnClose
      >
        <div style={{ marginBottom: 8 }}>{t('itsm.ticket.closeReason')}</div>
        <Input.TextArea rows={3} maxLength={500} value={closeReason} onChange={(e) => setCloseReason(e.target.value)}
          placeholder={t('itsm.ticket.closeReasonPlaceholder')} />
      </Modal>

      <Modal
        open={!!previewImage}
        title={previewImage?.title}
        footer={[
          <Button
            key="download"
            icon={<DownloadOutlined />}
            onClick={() => {
              if (previewImage) {
                const a = document.createElement('a');
                a.href = previewImage.url;
                a.download = previewImage.title;
                document.body.appendChild(a);
                a.click();
                a.remove();
              }
            }}
          >
            {t('common.download')}
          </Button>,
          <Button key="close" type="primary" onClick={closePreviewImage}>
            {t('common.close')}
          </Button>,
        ]}
        onCancel={closePreviewImage}
        width={800}
        destroyOnClose
        centered
      >
        {previewLoading ? (
          <div style={{ textAlign: 'center', padding: 40 }}>
            <Spin />
          </div>
        ) : (
          previewImage && (
            <div style={{ textAlign: 'center', maxHeight: '70vh', overflow: 'auto' }}>
              <img
                src={previewImage.url}
                alt={previewImage.title}
                style={{ maxWidth: '100%', maxHeight: '68vh', objectFit: 'contain', borderRadius: 4 }}
              />
            </div>
          )
        )}
      </Modal>
    </div>
  );
}
