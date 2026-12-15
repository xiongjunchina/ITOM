import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Button,
  Card,
  DatePicker,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Progress,
  Select,
  Space,
  Switch,
  Tag,
  Timeline,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CalendarOutlined,
  CheckCircleOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  StopOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import Table from '../../components/SortableTable';
import BatchDeleteToolbar from '../../components/BatchDeleteToolbar';
import { api } from '../../api/client';
import type { Member, TicketPriority, WorkTaskRow, WorkTaskStatus } from '../../api/types';
import { PRIORITY_COLORS } from '../../api/types';
import { useT } from '../../i18n';

const STATUSES: WorkTaskStatus[] = ['登记', '排期', '执行', '暂停', '关闭', '中止'];
const NEXT: Record<string, WorkTaskStatus[]> = {
  登记: ['排期', '中止'], 排期: ['执行', '中止'], 执行: ['暂停', '关闭', '中止'], 暂停: ['执行', '中止'], 关闭: [], 中止: [],
};

interface TaskFormValues {
  title: string;
  description: string;
  task_type: string;
  source_type: string;
  source_id?: string;
  assignee?: string;
  priority: TicketPriority;
  plan_start?: Dayjs;
  plan_date?: Dayjs;
  plan_effort?: number;
  actual_effort?: number;
  performance_bucket: string;
}

export default function DelegatedTasksPage() {
  const t = useT();
  const [rows, setRows] = useState<WorkTaskRow[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<string>();
  const [mineOnly, setMineOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editing, setEditing] = useState<WorkTaskRow | null>(null);
  const [transitioning, setTransitioning] = useState<{ row: WorkTaskRow; to: WorkTaskStatus } | null>(null);
  const [bulkTransitioning, setBulkTransitioning] = useState<WorkTaskStatus | null>(null);
  const [detail, setDetail] = useState<WorkTaskRow | null>(null);
  const [progressOpen, setProgressOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<TaskFormValues>();
  const [transitionForm] = Form.useForm<{ reason: string }>();
  const [progressForm] = Form.useForm<{ progress_percent?: number; comment: string }>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.getList<WorkTaskRow>('/task-management/work-tasks', {
        status: status || undefined,
        scope: mineOnly ? 'mine' : undefined,
      });
      setRows(result.items);
    } catch {
      // API client 已统一提示错误
    } finally {
      setLoading(false);
    }
  }, [mineOnly, status]);

  useEffect(() => { void load(); }, [load]);

  const loadMembers = () => {
    if (members.length === 0) {
      api.getList<Member>('/members', { page: 1, page_size: 2000, scope: 'it' }).then((result) => setMembers(result.items)).catch(() => undefined);
    }
  };

  const openCreate = () => {
    form.resetFields();
    form.setFieldsValue({ priority: 'P3', task_type: '其他', source_type: 'manual', performance_bucket: 'role_result' });
    setEditing(null);
    loadMembers();
    // null 代表新建；单独用 editingId 避免把 Modal 误认为编辑态
    setCreateOpen(true);
  };

  const [createOpen, setCreateOpen] = useState(false);

  const openEdit = (row: WorkTaskRow) => {
    form.setFieldsValue({
      title: row.title,
      description: row.description,
      task_type: row.task_type,
      source_type: row.source_type,
      source_id: row.source_id || undefined,
      assignee: row.assignee || undefined,
      priority: row.priority,
      plan_start: row.plan_start ? dayjs(row.plan_start) : undefined,
      plan_date: row.plan_date ? dayjs(row.plan_date) : undefined,
      plan_effort: row.plan_effort ?? undefined,
      actual_effort: row.actual_effort ?? undefined,
      performance_bucket: row.performance_bucket,
    });
    setEditing(row);
    setCreateOpen(false);
    loadMembers();
  };

  const submitForm = async () => {
    const values = await form.validateFields();
    const payload = {
      ...values,
      plan_start: values.plan_start?.format('YYYY-MM-DD'),
      plan_date: values.plan_date?.format('YYYY-MM-DD'),
    };
    setSaving(true);
    try {
      if (editing) {
        await api.patch(`/task-management/work-tasks/${editing.id}`, payload);
        message.success(t('task.updated'));
      } else {
        await api.post('/task-management/work-tasks', payload);
        message.success(t('task.created'));
      }
      setCreateOpen(false);
      setEditing(null);
      await load();
    } catch {
      // API client 已统一提示错误
    } finally {
      setSaving(false);
    }
  };

  const openTransition = (row: WorkTaskRow, to: WorkTaskStatus) => {
    transitionForm.resetFields();
    setTransitioning({ row, to });
  };

  const submitTransition = async () => {
    if (!transitioning && !bulkTransitioning) return;
    const values = await transitionForm.validateFields();
    setSaving(true);
    try {
      if (transitioning) {
        await api.post(`/task-management/work-tasks/${transitioning.row.id}/transition`, { to: transitioning.to, reason: values.reason || '' });
        message.success(t('task.transitionDone'));
        setTransitioning(null);
      } else if (bulkTransitioning) {
        const eligible = rows.filter((row) => (
          selectedIds.includes(row.id)
          && row.capabilities.transition
          && NEXT[row.status].includes(bulkTransitioning)
        ));
        let succeeded = 0;
        const failures: string[] = [];
        for (const row of eligible) {
          try {
            await api.post(`/task-management/work-tasks/${row.id}/transition`, {
              to: bulkTransitioning,
              reason: values.reason || '',
            });
            succeeded += 1;
          } catch {
            failures.push(row.task_code);
          }
        }
        const skipped = selectedIds.length - eligible.length;
        if (failures.length === 0) {
          message.success(`已${bulkTransitioning} ${succeeded} 条；跳过 ${skipped} 条不适用记录`);
        } else {
          Modal.warning({
            title: '批量操作结果',
            content: `成功 ${succeeded} 条，跳过 ${skipped} 条，失败 ${failures.length} 条：${failures.join('、')}`,
          });
        }
        setBulkTransitioning(null);
        setSelectedIds([]);
      }
      await load();
    } catch {
      // API client 已统一提示错误
    } finally {
      setSaving(false);
    }
  };

  const openBulkTransition = (to: WorkTaskStatus) => {
    transitionForm.resetFields();
    setBulkTransitioning(to);
  };

  const remove = (row: WorkTaskRow) => {
    Modal.confirm({
      title: t('task.deleteConfirm'), okText: t('common.delete'), okButtonProps: { danger: true }, cancelText: t('common.cancel'),
      onOk: async () => { await api.delete(`/task-management/work-tasks/${row.id}`); message.success(t('common.deleted')); void load(); },
    });
  };

  const openDetail = async (row: WorkTaskRow) => {
    const current = await api.get<WorkTaskRow>(`/task-management/work-tasks/${row.id}`);
    setDetail(current);
  };

  const submitProgress = async () => {
    if (!detail) return;
    const values = await progressForm.validateFields();
    setSaving(true);
    try {
      const current = await api.post<WorkTaskRow>(`/task-management/work-tasks/${detail.id}/progress`, values);
      message.success(t('task.progress.saved'));
      setDetail(current);
      setProgressOpen(false);
      progressForm.resetFields();
      await load();
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnsType<WorkTaskRow> = [
    {
      title: t('task.code'),
      dataIndex: 'task_code',
      width: 145,
      render: (value, row) => (
        <Button type="link" size="small" style={{ padding: 0 }} onClick={() => void openDetail(row)}>
          <span className="font-mono text-xs text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
            {value}
          </span>
        </Button>
      ),
    },
    { title: t('task.title'), dataIndex: 'title', width: 260, ellipsis: true },
    { title: t('task.taskType'), dataIndex: 'task_type', width: 110 },
    { title: t('task.assignee'), dataIndex: 'assignee_name', width: 110, render: (v) => v || '-' },
    { title: t('task.registrar'), dataIndex: 'registrar_name', width: 110, render: (v) => v || '-' },
    {
      title: t('task.priority'),
      dataIndex: 'priority',
      width: 90,
      onCell: () => ({ className: 'cell-nowrap' }),
      render: (v: TicketPriority) => (
        <Tag color={PRIORITY_COLORS[v]} className="priority-pill" style={{ whiteSpace: 'nowrap' }}>
          {v}
        </Tag>
      ),
    },
    { title: t('common.status'), dataIndex: 'status', width: 90, render: (v) => <Tag>{v}</Tag> },
    { title: t('task.planDate'), dataIndex: 'plan_date', width: 120, render: (v) => v || '-' },
    { title: t('task.progress.latest'), dataIndex: 'latest_progress', width: 220, ellipsis: true, render: (v: WorkTaskRow['latest_progress']) => v?.comment || '-' },
    {
      title: t('common.actions'), key: 'actions', width: 240, fixed: 'right',
      render: (_: unknown, row: WorkTaskRow) => <Space size={0} wrap>
        <Button type="link" size="small" onClick={() => void openDetail(row)}>{t('common.detail')}</Button>
        {row.capabilities.edit && <Button type="link" size="small" onClick={() => openEdit(row)}>{t('common.edit')}</Button>}
        {row.capabilities.transition && NEXT[row.status].map((next) => <Button key={next} type="link" size="small" onClick={() => openTransition(row, next)}>{next}</Button>)}
        {row.capabilities.delete && <Button type="link" size="small" danger onClick={() => remove(row)}>{t('common.delete')}</Button>}
      </Space>,
    },
  ];

  const selectedRows = rows.filter((row) => selectedIds.includes(row.id));
  const deletableSelectedIds = selectedRows.filter((row) => row.capabilities.delete).map((row) => row.id);
  const transitionMeta: Array<{ to: WorkTaskStatus; icon: ReactNode }> = [
    { to: '排期', icon: <CalendarOutlined /> },
    { to: '执行', icon: <PlayCircleOutlined /> },
    { to: '暂停', icon: <PauseCircleOutlined /> },
    { to: '关闭', icon: <CheckCircleOutlined /> },
    { to: '中止', icon: <StopOutlined /> },
  ];
  const batchTransitionActions = transitionMeta.flatMap(({ to, icon }) => {
    const count = selectedRows.filter((row) => row.capabilities.transition && NEXT[row.status].includes(to)).length;
    return count > 0 ? [{
      key: `transition-${to}`,
      label: `${to}（${count}）`,
      icon,
      danger: to === '中止',
      onClick: () => openBulkTransition(to),
    }] : [];
  });

  const delegatedStats = useMemo(() => {
    const total = rows.length;
    const active = rows.filter((r) => r.status === '排期' || r.status === '执行').length;
    const pending = rows.filter((r) => r.status === '登记').length;
    const closed = rows.filter((r) => r.status === '关闭' || r.status === '中止').length;
    return { total, active, pending, closed };
  }, [rows]);

  return (
    <Card className="bezel-card" title={t('menu./task-management/delegated')}>
      <div className="ticket-stats-strip">
        <div
          className={`ticket-stat-chip ticket-stat-chip--clickable ${status === undefined ? 'ticket-stat-chip--active' : ''}`}
          onClick={() => setStatus(undefined)}
          title="点击查看全部委派任务"
        >
          <span className="ticket-stat-chip__label">全部委派任务</span>
          <span className="ticket-stat-chip__value font-mono">{delegatedStats.total}</span>
        </div>
        <div
          className={`ticket-stat-chip ticket-stat-chip--clickable ${status === '执行' ? 'ticket-stat-chip--active' : ''}`}
          onClick={() => setStatus((curr) => (curr === '执行' ? undefined : '执行'))}
          title="点击筛选执行中任务"
        >
          <span className="ticket-stat-chip__label">执行与排期中</span>
          <span className="ticket-stat-chip__value font-mono" style={{ color: '#2563eb' }}>
            {delegatedStats.active}
          </span>
        </div>
        <div
          className={`ticket-stat-chip ticket-stat-chip--clickable ${status === '登记' ? 'ticket-stat-chip--active' : ''}`}
          onClick={() => setStatus((curr) => (curr === '登记' ? undefined : '登记'))}
          title="点击筛选待确认登记任务"
        >
          <span className="ticket-stat-chip__label">待确认登记</span>
          <span className="ticket-stat-chip__value font-mono" style={{ color: '#64748b' }}>
            {delegatedStats.pending}
          </span>
        </div>
        <div
          className={`ticket-stat-chip ticket-stat-chip--clickable ${status === '关闭' ? 'ticket-stat-chip--active' : ''}`}
          onClick={() => setStatus((curr) => (curr === '关闭' ? undefined : '关闭'))}
          title="点击筛选已完成/关闭任务"
        >
          <span className="ticket-stat-chip__label">已完成 / 关闭</span>
          <span className="ticket-stat-chip__value font-mono" style={{ color: '#10b981' }}>
            {delegatedStats.closed}
          </span>
        </div>
      </div>

      <div className="ticket-filter-bar">
        <Space wrap size={10}>
          <Select allowClear style={{ width: 140 }} placeholder={t('task.filter.status')} value={status} onChange={setStatus} options={STATUSES.map((v) => ({ value: v, label: v }))} />
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: '#475569' }}>
            {t('task.filter.onlyMine')} <Switch size="small" checked={mineOnly} onChange={setMineOnly} />
          </span>
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>{t('common.refresh')}</Button>
        </Space>
        <Space size={8}>
          <span style={{ fontSize: 12, color: '#64748b' }} className="font-mono">
            共 {rows.length} 条任务
          </span>
          <Button className="task-register-hitbox" type="primary" icon={<PlusOutlined />} onClick={openCreate}>{t('task.register')}</Button>
        </Space>
      </div>
      <BatchDeleteToolbar
        endpoint="/task-management/work-tasks/batch-delete"
        selectedIds={deletableSelectedIds}
        selectedCount={selectedIds.length}
        entityName="委派任务"
        actions={batchTransitionActions}
        onCompleted={() => {
          setSelectedIds([]);
          void load();
        }}
      />
      <Table<WorkTaskRow>
        rowKey="id" loading={loading} columns={columns} dataSource={rows}
        rowSelection={{
          selectedRowKeys: selectedIds,
          onChange: (keys) => setSelectedIds(keys.map(String)),
          getCheckboxProps: (row) => ({
            disabled: !row.capabilities.delete && !(row.capabilities.transition && NEXT[row.status].length > 0),
          }),
        }}
        standardToolbar={{ exportFileName: '委派任务', searchPlaceholder: t('task.search') }} sticky scroll={{ x: 1320 }} pagination={false}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('task.empty')} /> }}
      />

      <Modal title={editing ? t('task.edit') : t('task.register')} open={createOpen || !!editing} onOk={() => void submitForm()} confirmLoading={saving} onCancel={() => { setCreateOpen(false); setEditing(null); }} destroyOnClose width={680}>
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="title" label={t('task.title')} rules={[{ required: true, message: t('task.titleRequired') }]}><Input maxLength={200} /></Form.Item>
          <Form.Item name="description" label={t('task.description')} rules={[{ required: true, message: t('task.descriptionRequired') }]}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
          <Space wrap size={16}>
            <Form.Item name="task_type" label={t('task.taskType')} rules={[{ required: true }]}><Select style={{ width: 150 }} options={['技术研究', '跨团队支持', '知识分享', '系统优化', '运维执行', '其他'].map((v) => ({ value: v, label: v }))} /></Form.Item>
            <Form.Item name="source_type" label={t('task.source')}><Select style={{ width: 150 }} options={['manual', 'ticket', 'problem', 'incident'].map((v) => ({ value: v, label: t(`task.source.${v}`) }))} /></Form.Item>
            <Form.Item name="priority" label={t('task.priority')}><Select style={{ width: 100 }} options={['P1', 'P2', 'P3', 'P4'].map((v) => ({ value: v, label: v }))} /></Form.Item>
          </Space>
          <Space wrap size={16}>
            <Form.Item name="assignee" label={t('task.assignee')}><Select allowClear showSearch optionFilterProp="label" style={{ width: 180 }} options={members.map((m) => ({ value: m.id, label: m.name }))} /></Form.Item>
            <Form.Item name="plan_start" label={t('task.planStart')}><DatePicker /></Form.Item>
            <Form.Item name="plan_date" label={t('task.planDate')}><DatePicker /></Form.Item>
            <Form.Item name="plan_effort" label={t('task.planEffort')}><InputNumber min={0} precision={1} /></Form.Item>
          </Space>
          {editing && <Space wrap><Form.Item name="actual_effort" label={t('task.actualEffort')}><InputNumber min={0} precision={1} /></Form.Item><Form.Item name="performance_bucket" label={t('task.performance')}><Select style={{ width: 180 }} options={[{ value: 'role_result', label: t('task.performanceRole') }, { value: 'team_contribution', label: t('task.performanceTeam') }]} /></Form.Item></Space>}
          {!editing && <Form.Item name="performance_bucket" label={t('task.performance')}><Select style={{ width: 220 }} options={[{ value: 'role_result', label: t('task.performanceRole') }, { value: 'team_contribution', label: t('task.performanceTeam') }]} /></Form.Item>}
          <Form.Item name="source_id" label={t('task.sourceId')}><Input /></Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`${t('task.transition')}：${transitioning?.to ?? bulkTransitioning ?? ''}${bulkTransitioning ? `（批量）` : ''}`}
        open={!!transitioning || !!bulkTransitioning}
        onOk={() => void submitTransition()}
        confirmLoading={saving}
        onCancel={() => { setTransitioning(null); setBulkTransitioning(null); }}
        destroyOnClose
      >
        <Form form={transitionForm} layout="vertical">
          <Form.Item
            name="reason"
            label={['暂停', '中止', '关闭'].includes(transitioning?.to ?? bulkTransitioning ?? '') ? t('task.reason') : t('common.remark')}
            rules={['暂停', '中止'].includes(transitioning?.to ?? bulkTransitioning ?? '') ? [{ required: true, min: 2, message: t('task.reasonRequired') }] : []}
          >
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal title={detail ? `${detail.task_code} · ${detail.title}` : t('common.detail')} open={!!detail} footer={null} onCancel={() => setDetail(null)} width={760} destroyOnClose>
        {detail && <>
          <Space wrap style={{ marginBottom: 12 }}>
            <Tag>{detail.status}</Tag>
            <Tag color={PRIORITY_COLORS[detail.priority]}>{detail.priority}</Tag>
            {detail.capabilities.progress && <Button type="primary" onClick={() => { progressForm.resetFields(); setProgressOpen(true); }}>{t('task.progress.add')}</Button>}
          </Space>
          <Typography.Paragraph>{detail.description}</Typography.Paragraph>
          <Typography.Text strong>{t('task.progress.timeline')}</Typography.Text>
          <Timeline
            style={{ marginTop: 18 }}
            items={detail.progress_entries.map((entry) => ({
              children: <div>
                <Space wrap>
                  <Typography.Text strong>{entry.author_name || '-'}</Typography.Text>
                  <Tag>{entry.status_snapshot}</Tag>
                  {entry.progress_percent != null && <Progress percent={entry.progress_percent} size="small" style={{ width: 160 }} />}
                  <Typography.Text type="secondary">{dayjs(entry.created_at).format('YYYY-MM-DD HH:mm')}</Typography.Text>
                </Space>
                <div>{entry.comment}</div>
              </div>,
            }))}
          />
          {detail.progress_entries.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('task.progress.empty')} />}
        </>}
      </Modal>

      <Modal title={t('task.progress.add')} open={progressOpen} onOk={() => void submitProgress()} confirmLoading={saving} onCancel={() => setProgressOpen(false)} destroyOnClose>
        <Form form={progressForm} layout="vertical">
          <Form.Item name="progress_percent" label={t('task.progress.percent')}><InputNumber min={0} max={100} precision={0} addonAfter="%" style={{ width: 180 }} /></Form.Item>
          <Form.Item name="comment" label={t('task.progress.comment')} rules={[{ required: true, message: t('task.progress.commentRequired') }]}><Input.TextArea rows={4} maxLength={2000} /></Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
