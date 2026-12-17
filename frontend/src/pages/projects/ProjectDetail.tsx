import { useCallback, useEffect, useMemo, useState, type DragEvent as ReactDragEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Pagination,
  Popconfirm,
  Progress,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Switch,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  Upload,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import Table from '../../components/SortableTable';
import {
  ArrowLeftOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  HolderOutlined,
  PaperClipOutlined,
  PlusOutlined,
  SwapOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import { api } from '../../api/client';
import { useGoBack } from '../../utils/nav';
import AdjacentRecordNavigator from '../../components/AdjacentRecordNavigator';
import { useT } from '../../i18n';
import { useEnums } from '../../i18n/enums';
import { ExampleAlert } from '../../components/ExampleTag';
import DocumentTypeHint from '../../components/DocumentTypeHint';
import RecordRelationsPanel from '../../components/RecordRelationsPanel';
import { useAuthStore } from '../../stores/auth';
import StickyTable from '../../components/StickyTable';
import BatchDeleteToolbar from '../../components/BatchDeleteToolbar';
import GanttChart from '../../components/GanttChart';
import ImportButtons from '../../components/ImportButtons';
import WbsRoundtripButtons from '../../components/WbsRoundtripButtons';
import ReasonModal from './ReasonModal';
import ProjectEditModal from './ProjectEditModal';
import { selectHierarchySafeWbsPage, type WbsDisplayLimit } from './wbsDisplayLimit';
import {
  normalizeWbsMoveRoots,
  resolveWbsDropDestination,
  toggleWbsBranchSelection,
  wbsBranchIds,
  wbsDropPositionFromRatio,
  wbsSelectionState,
  type WbsDropPosition,
} from './wbsHierarchySelection';
import type {
  AllowedTransition,
  AttachmentItem,
  CostEntry,
  Member,
  Milestone,
  MilestoneTrackingRow,
  ProjectDetail as ProjectDetailData,
  ProjectBudgetItem,
  ProjectEffortEntry,
  ProjectInvestmentSummary,
  ProjectOrgEntry,
  Risk,
  RiskGrade,
  WbsStatus,
  WbsTask,
} from '../../api/types';
import { RISK_GRADES } from '../../api/types';
import { HealthDot, RiskLevelTag, StatusBadge, fmt10k, fmtPct } from './shared';

const WBS_TAG_COLORS: Record<WbsStatus, string> = {
  未开始: 'default',
  进行中: 'processing',
  已完成: 'success',
  已延期: 'error',
};

/** 进度偏差(天)着色单元：null→'-'，>0 红「+N」，<0 绿，0 灰 */
function renderDeviation(v: number | null | undefined): React.ReactNode {
  if (v == null) return '-';
  if (v > 0) return <span style={{ color: '#ff4d4f' }}>{`+${v}`}</span>;
  if (v < 0) return <span style={{ color: '#52c41a' }}>{v}</span>;
  return <span style={{ color: '#8c8c8c' }}>0</span>;
}

/** 动态文本分行解析：优先按换行符切分；若在单行中紧凑录入了多条带日期或动作前缀的记录，按日期边界智能分行 */
function splitProjectUpdates(text: string | null | undefined): string[] {
  if (!text || !text.trim()) return [];
  const rawLines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const result: string[] = [];

  // 智能拆分单行中粘连的多条动态：
  // 1. 标点或空白后跟随日期+冒号/空格（例如 "。2026.12.2:" 或 " 2026-12-10："）
  // 2. 括号包裹的日期或状态标签（例如 "【2026.12.12】" 或 "[进展]"）
  // 3. 空格后跟随数字序号（例如 " 2. "）
  const entrySplitter = /(?<=[。；;!！\s”"']|^)(?=(?:\d{4}[.\-/年]\d{1,2}[.\-/月]\d{1,2}[日号]?[:：\s]))|(?<=\S|^)(?=(?:\[\d{4}|【\d{4}|\[(?:暂停|关闭|重启|立项|进展|风险|交付|上线)\]|【(?:暂停|关闭|重启|立项|进展|风险|交付|上线)】))|(?<=\S)\s+(?=\d+[\.、]\s*)/g;

  for (const line of rawLines) {
    const parts = line.split(entrySplitter).map((s) => s.trim()).filter(Boolean);
    if (parts.length > 1) {
      result.push(...parts);
    } else {
      result.push(line);
    }
  }
  return result;
}

/** 状态 Tag（后端已算好，直接展示） */
function WbsStatusTag({ status, label }: { status: WbsStatus; label: string }): JSX.Element {
  return <Tag color={WBS_TAG_COLORS[status] ?? 'default'}>{label}</Tag>;
}

const WBS_PROGRESS_PRESETS = [0, 50, 100] as const;

/** WBS 完成度：提供常用预设，同时允许录入 0–100 的任意整数。 */
function WbsProgressEditor({
  value,
  onChange,
  customLabel,
  aggregateLabel,
  cascadeLabel,
  hasChildren = false,
}: {
  value: number;
  onChange: (value: number) => void;
  customLabel: string;
  aggregateLabel: string;
  cascadeLabel: string;
  hasChildren?: boolean;
}): JSX.Element {
  if (hasChildren) {
    return (
      <Select
        size="small"
        value="aggregate"
        style={{ width: 142 }}
        options={[
          { value: 'aggregate', label: `${value}% · ${aggregateLabel}` },
          { value: '100', label: cascadeLabel },
        ]}
        aria-label="父级完成度"
        onChange={(next: string) => {
          if (next === '100') onChange(100);
        }}
      />
    );
  }

  const isPreset = WBS_PROGRESS_PRESETS.includes(value as (typeof WBS_PROGRESS_PRESETS)[number]);
  const [customValue, setCustomValue] = useState(value);
  const [customMode, setCustomMode] = useState(!isPreset);

  useEffect(() => {
    setCustomValue(value);
    setCustomMode(!WBS_PROGRESS_PRESETS.includes(value as (typeof WBS_PROGRESS_PRESETS)[number]));
  }, [value]);

  const mode = customMode ? 'custom' : String(value);
  return (
    <Space size={4} wrap={false}>
      <Select
        size="small"
        value={mode}
        style={{ width: 76 }}
        options={[
          ...WBS_PROGRESS_PRESETS.map((p) => ({ value: String(p), label: `${p}%` })),
          { value: 'custom', label: customLabel },
        ]}
        aria-label="完成度预设"
        onChange={(next: string) => {
          if (next === 'custom') {
            setCustomValue(value);
            setCustomMode(true);
            return;
          }
          const parsed = Number(next);
          if (Number.isInteger(parsed)) {
            setCustomMode(false);
            onChange(Math.min(100, Math.max(0, parsed)));
          }
        }}
      />
      {mode === 'custom' && (
        <InputNumber
          size="small"
          value={customValue}
          style={{ width: 78 }}
          min={0}
          max={100}
          precision={0}
          formatter={(next) => `${next ?? ''}%`}
          parser={(next) => Number((next ?? '').replace('%', ''))}
          aria-label="自定义完成度"
          onChange={(next) => {
            if (next == null || !Number.isInteger(Number(next))) return;
            const normalized = Math.min(100, Math.max(0, Number(next)));
            setCustomValue(normalized);
            onChange(normalized);
          }}
        />
      )}
    </Space>
  );
}

function formatSize(size: number): string {
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  if (size >= 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${size} B`;
}

/** 章程信息小节：加粗标题 + 内容（概述 tab 分段展示用） */
function CharterSection({ title, children }: { title: React.ReactNode; children: React.ReactNode }): JSX.Element {
  return (
    <div>
      <Typography.Text strong>{title}</Typography.Text>
      <div style={{ marginTop: 4 }}>{children}</div>
    </div>
  );
}

/** 章程多行文本：pre-wrap 保留换行，空显示 - */
function CharterText({ value }: { value: string | null | undefined }): JSX.Element {
  return value ? (
    <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>{value}</Typography.Paragraph>
  ) : (
    <Typography.Text type="secondary">-</Typography.Text>
  );
}

interface WbsNode extends WbsTask {
  children?: WbsNode[];
}

/** 平铺任务 → 树（孤儿节点归为根） */
function buildWbsTree(list: WbsTask[]): WbsNode[] {
  const ids = new Set(list.map((t) => t.id));
  const map = new Map<string, WbsNode>(list.map((t) => [t.id, { ...t }]));
  const roots: WbsNode[] = [];
  list.forEach((t) => {
    const node = map.get(t.id)!;
    const pid = t.parent_task_id && ids.has(t.parent_task_id) ? t.parent_task_id : null;
    if (pid) {
      const parent = map.get(pid)!;
      (parent.children ??= []).push(node);
    } else {
      roots.push(node);
    }
  });
  const bySort = (a: WbsNode, b: WbsNode) => a.sort - b.sort || a.wbs_code.localeCompare(b.wbs_code, undefined, { numeric: true });
  roots.sort(bySort);
  map.forEach((node) => node.children?.sort(bySort));
  return roots;
}

function wbsDescendantIds(taskId: string, tasks: WbsTask[]): Set<string> {
  const children = new Map<string, string[]>();
  tasks.forEach((task) => {
    if (!task.parent_task_id) return;
    const rows = children.get(task.parent_task_id) ?? [];
    rows.push(task.id);
    children.set(task.parent_task_id, rows);
  });
  const result = new Set<string>();
  const pending = [...(children.get(taskId) ?? [])];
  while (pending.length) {
    const id = pending.pop()!;
    if (result.has(id)) continue;
    result.add(id);
    pending.push(...(children.get(id) ?? []));
  }
  return result;
}

function WbsInlineRemarksEditor({
  value,
  editable,
  onSave,
}: {
  value: string | null;
  editable: boolean;
  onSave: (val: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value ?? '');
  useEffect(() => setText(value ?? ''), [value]);

  if (!editable) {
    return value ? <Tooltip title={value}>{value}</Tooltip> : <span>-</span>;
  }

  if (editing) {
    return (
      <Input
        size="small"
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onPressEnter={() => {
          setEditing(false);
          if (text !== (value ?? '')) onSave(text);
        }}
        onBlur={() => {
          setEditing(false);
          if (text !== (value ?? '')) onSave(text);
        }}
      />
    );
  }

  return (
    <span
      style={{ cursor: 'pointer', display: 'inline-block', width: '100%' }}
      onDoubleClick={() => setEditing(true)}
      title="双击就地编辑备注"
    >
      {value ? (
        <Tooltip title={value} placement="topLeft">
          <div
            style={{
              maxWidth: 150,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {value}
          </div>
        </Tooltip>
      ) : (
        <span style={{ color: '#94a3b8' }}>-</span>
      )}
    </span>
  );
}

export default function ProjectDetail() {
  const t = useT();
  const et = useEnums();
  const { id } = useParams<{ id: string }>();
  const goBack = useGoBack();
  const user = useAuthStore((s) => s.user);

  const [detail, setDetail] = useState<ProjectDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [wbs, setWbs] = useState<WbsTask[]>([]);
  const [wbsDisplayLimit, setWbsDisplayLimit] = useState<WbsDisplayLimit>(50);
  const [wbsPage, setWbsPage] = useState(1);
  const [selectedWbsIds, setSelectedWbsIds] = useState<string[]>([]);
  const [, setMilestones] = useState<Milestone[]>([]);
  const [milestoneTracking, setMilestoneTracking] = useState<MilestoneTrackingRow[]>([]);
  const [risks, setRisks] = useState<Risk[]>([]);
  const [costs, setCosts] = useState<CostEntry[]>([]);
  const [budgetItems, setBudgetItems] = useState<ProjectBudgetItem[]>([]);
  const [effortEntries, setEffortEntries] = useState<ProjectEffortEntry[]>([]);
  const [investmentSummary, setInvestmentSummary] = useState<ProjectInvestmentSummary>();
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [activeTab, setActiveTab] = useState<string>('overview');
  const [ganttExpanded, setGanttExpanded] = useState(true);
  const [progressViewMode, setProgressViewMode] = useState<'all' | 'wbs' | 'milestones' | 'deliverables'>('all');

  // ---------- 加载 ----------
  const loadDetail = useCallback(async () => {
    if (!id) return;
    try {
      setDetail(await api.get<ProjectDetailData>(`/projects/${id}`));
    } catch {
      // 已统一提示
    }
  }, [id]);

  const loadWbs = useCallback(async () => {
    if (!id) return;
    try {
      const items = (await api.getList<WbsTask>(`/projects/${id}/wbs`)).items;
      setWbs(items);
      const selectableIds = new Set(items.filter((task) => !task.completed_locked).map((task) => task.id));
      setSelectedWbsIds((current) => current.filter((taskId) => selectableIds.has(taskId)));
    } catch {
      // 已统一提示
    }
  }, [id]);

  const loadMilestones = useCallback(async () => {
    if (!id) return;
    try {
      setMilestones((await api.getList<Milestone>(`/projects/${id}/milestones`)).items);
    } catch {
      // 已统一提示
    }
  }, [id]);

  const loadMilestoneTracking = useCallback(async () => {
    if (!id) return;
    try {
      setMilestoneTracking((await api.getList<MilestoneTrackingRow>(`/projects/${id}/milestone-tracking`)).items);
    } catch {
      // 已统一提示
    }
  }, [id]);

  const loadRisks = useCallback(async () => {
    if (!id) return;
    try {
      setRisks((await api.getList<Risk>(`/projects/${id}/risks`)).items);
    } catch {
      // 已统一提示
    }
  }, [id]);

  const loadCosts = useCallback(async () => {
    if (!id) return;
    try {
      setCosts((await api.getList<CostEntry>(`/projects/${id}/costs`)).items);
    } catch {
      // 已统一提示
    }
  }, [id]);

  const loadInvestment = useCallback(async () => {
    if (!id) return;
    try {
      const [budgets, efforts, summary] = await Promise.all([
        api.getList<ProjectBudgetItem>(`/projects/${id}/budget-items`),
        api.getList<ProjectEffortEntry>(`/projects/${id}/effort-entries`),
        api.get<ProjectInvestmentSummary>(`/projects/${id}/investment-summary`),
      ]);
      setBudgetItems(budgets.items);
      setEffortEntries(efforts.items);
      setInvestmentSummary(summary);
    } catch {
      // 已统一提示
    }
  }, [id]);

  const loadAttachments = useCallback(async () => {
    if (!id) return;
    try {
      setAttachments(
        (await api.getList<AttachmentItem>('/attachments', { entity_type: 'project', entity_id: id })).items,
      );
    } catch {
      // 已统一提示
    }
  }, [id]);

  useEffect(() => {
    setLoading(true);
    void Promise.all([
      loadDetail(),
      loadWbs(),
      loadMilestones(),
      loadMilestoneTracking(),
      loadRisks(),
      loadCosts(),
      loadInvestment(),
      loadAttachments(),
    ]).finally(() => setLoading(false));
  }, [loadDetail, loadWbs, loadMilestones, loadMilestoneTracking, loadRisks, loadCosts, loadInvestment, loadAttachments]);

  useEffect(() => {
    api
      .getList<Member>('/members', { page: 1, page_size: 2000, scope: 'it' })
      .then((res) => setMembers(res.items))
      .catch(() => undefined);
  }, []);

  const canEdit = detail?.can_edit ?? false;
  /** 示例数据只读：兜底隐藏 can_edit 覆盖不到的写入口（任务负责人路径/最新动态/附件上传） */
  const isExample = detail?.is_example === true;
  const isAdmin = !!user?.permissions?.['*'];
  const canDeleteExamples = isExample && isAdmin;
  const isFinal = detail?.status === 'closed' || detail?.status === 'cancelled';
  const memberOptions = useMemo(
    () =>
      members.map((m) => ({
        value: m.id,
        label: m.department_name ? `${m.name}（${m.department_name}）` : m.name,
      })),
    [members],
  );

  // ---------- 状态流转 ----------
  // 重启弹窗（closed/completed → active）：可选流程回退节点
  const [restartTr, setRestartTr] = useState<AllowedTransition | null>(null);
  const [restartSeq, setRestartSeq] = useState<number | undefined>(undefined);
  const [restartSaving, setRestartSaving] = useState(false);

  // 暂停/关闭必填理由（M14.1）
  const [reasonTr, setReasonTr] = useState<AllowedTransition | null>(null);

  const runTransition = (tr: AllowedTransition) => {
    if (tr.to === 'active' && (detail?.status === 'closed' || detail?.status === 'completed')) {
      setRestartSeq(undefined);
      setRestartTr(tr);
      return;
    }
    if (tr.to === 'paused' || tr.to === 'closed') {
      setReasonTr(tr);
      return;
    }
    Modal.confirm({
      title: t('proj.confirmTransitionTitle', { name: tr.to_name }),
      content: t('proj.confirmTransitionContent', { name: tr.to_name }),
      onOk: async () => {
        await api.post(`/projects/${id}/transition`, { to: tr.to, fields: {} });
        message.success(t('proj.actionOk'));
        void loadDetail();
      },
    });
  };

  const submitRestart = async () => {
    if (!restartTr) return;
    setRestartSaving(true);
    try {
      await api.post(`/projects/${id}/transition`, {
        to: restartTr.to,
        // 选了节点才带 process_step_seq（流程实例回退到该步骤）；不带则流程不动
        fields: restartSeq != null ? { process_step_seq: restartSeq } : {},
      });
      message.success(t('proj.actionOk'));
      setRestartTr(null);
      void loadDetail();
    } catch {
      // 已统一提示
    } finally {
      setRestartSaving(false);
    }
  };

  // ---------- 编辑基本信息（共享 ProjectEditModal） ----------
  const [editOpen, setEditOpen] = useState(false);

  // ---------- 动态 ----------
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateText, setUpdateText] = useState('');
  const [updateSaving, setUpdateSaving] = useState(false);

  const projectUpdates = useMemo(() => {
    return splitProjectUpdates(detail?.latest_update);
  }, [detail?.latest_update]);

  const handleSaveUpdate = async () => {
    setUpdateSaving(true);
    try {
      await api.patch(`/projects/${id}`, { latest_update: updateText.trim() });
      message.success(t('proj.latestUpdated'));
      setUpdateModalOpen(false);
      void loadDetail();
    } catch {
      // 已统一提示
    } finally {
      setUpdateSaving(false);
    }
  };

  // ---------- WBS ----------
  const [taskModal, setTaskModal] = useState<{ mode: 'create' | 'edit'; task?: WbsTask; parent?: WbsTask } | null>(
    null,
  );
  const [taskSaving, setTaskSaving] = useState(false);
  const [taskForm] = Form.useForm();
  const [expandedKeys, setExpandedKeys] = useState<readonly React.Key[]>([]);
  const [moveTask, setMoveTask] = useState<WbsTask | null>(null);
  const [moveParentId, setMoveParentId] = useState<string | null>(null);
  const [moveBeforeId, setMoveBeforeId] = useState<string | null>(null);
  const [moveSaving, setMoveSaving] = useState(false);
  const [draggingWbsId, setDraggingWbsId] = useState<string | null>(null);
  const [wbsDropTarget, setWbsDropTarget] = useState<{ id: string; position: WbsDropPosition } | null>(null);

  const wbsPageResult = useMemo(
    () => selectHierarchySafeWbsPage(wbs, wbsDisplayLimit, wbsPage),
    [wbs, wbsDisplayLimit, wbsPage],
  );
  const visibleWbs = wbsPageResult.rows;
  const wbsTree = useMemo(() => buildWbsTree(visibleWbs), [visibleWbs]);
  const phaseTasks = useMemo(
    () => wbs
      .filter((task) => !task.parent_task_id)
      .slice()
      .sort((a, b) => a.wbs_code.localeCompare(b.wbs_code, undefined, { numeric: true })),
    [wbs],
  );
  const deliverables = useMemo(
    () => wbs.filter((task) => task.deliverable && task.deliverable.trim().length > 0),
    [wbs],
  );
  const completedDeliverables = useMemo(
    () => deliverables.filter((task) => task.status === '已完成'),
    [deliverables],
  );
  const wbsStructureLockedTreeIds = useMemo(() => {
    const byId = new Map(wbs.map((task) => [task.id, task]));
    const locked = new Set<string>();
    for (const task of wbs) {
      if (!task.structure_locked) continue;
      locked.add(task.id);
      const visited = new Set<string>();
      let parentId = task.parent_task_id;
      while (parentId && !visited.has(parentId)) {
        visited.add(parentId);
        locked.add(parentId);
        parentId = byId.get(parentId)?.parent_task_id ?? null;
      }
    }
    return locked;
  }, [wbs]);
  useEffect(() => {
    setExpandedKeys(wbs.map((t) => t.id));
  }, [wbs]);

  const moveDescendantIds = useMemo(() => (moveTask ? wbsDescendantIds(moveTask.id, wbs) : new Set<string>()), [moveTask, wbs]);
  const movableParentOptions = useMemo(
    () => wbs
      .filter((task) => !task.structure_locked && task.id !== moveTask?.id && !moveDescendantIds.has(task.id))
      .map((task) => ({ value: task.id, label: `${task.wbs_code} ${task.name}` })),
    [moveDescendantIds, moveTask?.id, wbs],
  );
  const moveSiblingOptions = useMemo(
    () => wbs
      .filter((task) => task.parent_task_id === moveParentId && task.id !== moveTask?.id)
      .map((task) => ({ value: task.id, label: `${task.wbs_code} ${task.name}` })),
    [moveParentId, moveTask?.id, wbs],
  );
  const activeDragRootIds = useMemo(
    () => (draggingWbsId ? normalizeWbsMoveRoots(wbs, selectedWbsIds, draggingWbsId) : []),
    [draggingWbsId, selectedWbsIds, wbs],
  );
  const activeDragTreeIds = useMemo(() => {
    const ids = new Set<string>();
    activeDragRootIds.forEach((rootId) => wbsBranchIds(wbs, rootId).forEach((taskId) => ids.add(taskId)));
    return ids;
  }, [activeDragRootIds, wbs]);

  const openTaskModal = (mode: 'create' | 'edit', task?: WbsTask, parent?: WbsTask) => {
    taskForm.resetFields();
    if (mode === 'edit' && task) {
      taskForm.setFieldsValue({
        name: task.name,
        assignee: task.assignee,
        dates: [dayjs(task.start_date), dayjs(task.end_date)],
        stage: task.stage ?? undefined,
        wbs_dict: task.wbs_dict ?? undefined,
        deliverable: task.deliverable ?? undefined,
        is_milestone: task.is_milestone ?? false,
        remarks: task.remarks ?? undefined,
        actual_start: task.actual_start ? dayjs(task.actual_start) : null,
        actual_end: task.actual_end ? dayjs(task.actual_end) : null,
        description: task.description ?? undefined,
        predecessor_ids: task.predecessor_ids ?? [],
      });
    }
    setTaskModal({ mode, task, parent });
  };

  const submitTask = async () => {
    if (!taskModal) return;
    const v = await taskForm.validateFields();
    const base = {
      name: v.name,
      assignee: v.assignee,
      start_date: (v.dates[0] as Dayjs).format('YYYY-MM-DD'),
      end_date: (v.dates[1] as Dayjs).format('YYYY-MM-DD'),
      stage: v.stage || null,
      wbs_dict: v.wbs_dict || null,
      deliverable: v.deliverable || null,
      is_milestone: !!v.is_milestone,
      remarks: v.remarks || null,
      description: v.description || null,
      predecessor_ids: v.predecessor_ids ?? [],
    };
    setTaskSaving(true);
    try {
      if (taskModal.mode === 'edit' && taskModal.task) {
        const payload: Record<string, unknown> = {
          ...base,
        };
        if (!taskModal.task.completed_locked) {
          payload.actual_start = v.actual_start ? (v.actual_start as Dayjs).format('YYYY-MM-DD') : null;
          payload.actual_end = v.actual_end ? (v.actual_end as Dayjs).format('YYYY-MM-DD') : null;
        }
        await api.patch(`/wbs/${taskModal.task.id}`, payload);
        message.success(t('proj.taskUpdated'));
      } else {
        await api.post(`/projects/${id}/wbs`, {
          ...base,
          parent_task_id: taskModal.parent?.id ?? null,
        });
        message.success(t('proj.taskCreated'));
      }
      setTaskModal(null);
      void loadWbs();
      void loadMilestoneTracking();
      void loadDetail();
    } catch {
      // 已统一提示
    } finally {
      setTaskSaving(false);
    }
  };

  const changeTaskProgress = async (task: WbsTask, progress: number) => {
    try {
      await api.patch(`/wbs/${task.id}`, { progress });
      await Promise.all([loadWbs(), loadMilestoneTracking(), loadDetail()]);
      message.success(t('proj.taskProgressUpdated'));
    } catch {
      // 403 等由拦截器统一中文提示
    }
  };

  const changeTaskRemarks = async (task: WbsTask, remarks: string) => {
    try {
      await api.patch(`/wbs/${task.id}`, { remarks });
      await loadWbs();
      message.success(t('proj.taskRemarksUpdated') || '已更新备注');
    } catch {
      // 已统一提示
    }
  };

  const deleteTask = async (task: WbsTask) => {
    try {
      await api.delete(`/wbs/${task.id}`);
      message.success(t('proj.taskDeleted'));
      void loadWbs();
      void loadMilestoneTracking();
      void loadDetail();
    } catch {
      // 已统一提示（有子任务时后端返回 400）
    }
  };

  const openMoveTask = (task: WbsTask) => {
    setMoveTask(task);
    setMoveParentId(task.parent_task_id);
    setMoveBeforeId(null);
  };

  const moveWbsTask = async (task: WbsTask, parentTaskId: string | null, beforeTaskId: string | null) => {
    setMoveSaving(true);
    try {
      await api.post(`/wbs/${task.id}/move`, {
        parent_task_id: parentTaskId,
        before_task_id: beforeTaskId,
      });
      message.success(t('proj.wbs.moveSaved'));
      setMoveTask(null);
      setDraggingWbsId(null);
      setWbsDropTarget(null);
      await Promise.all([loadWbs(), loadMilestoneTracking(), loadDetail()]);
    } catch {
      // 已统一提示，服务端会拒绝已开始/已完成、循环引用和跨层级参照。
    } finally {
      setMoveSaving(false);
    }
  };

  const moveWbsTasks = async (taskIds: string[], parentTaskId: string | null, beforeTaskId: string | null) => {
    if (!id || !taskIds.length) return;
    setMoveSaving(true);
    try {
      await api.post(`/projects/${id}/wbs/batch-move`, {
        task_ids: taskIds,
        parent_task_id: parentTaskId,
        before_task_id: beforeTaskId,
      });
      await Promise.all([loadWbs(), loadMilestoneTracking(), loadDetail()]);
      message.success(t('proj.wbs.batchMoveSaved', { count: taskIds.length }));
    } catch {
      // 服务端原子校验权限、完成锁、循环关系和目标排序；失败时不会部分移动。
    } finally {
      setMoveSaving(false);
      setDraggingWbsId(null);
      setWbsDropTarget(null);
    }
  };

  const draggedWbsRoots = (draggedId: string): string[] => (
    draggedId === draggingWbsId ? activeDragRootIds : normalizeWbsMoveRoots(wbs, selectedWbsIds, draggedId)
  );

  const draggedWbsTreeIds = (draggedId: string): Set<string> => {
    if (draggedId === draggingWbsId) return activeDragTreeIds;
    const ids = new Set<string>();
    for (const rootId of draggedWbsRoots(draggedId)) {
      wbsBranchIds(wbs, rootId).forEach((taskId) => ids.add(taskId));
    }
    return ids;
  };

  const wbsDropPosition = (event: ReactDragEvent<HTMLTableRowElement>): WbsDropPosition => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const ratio = bounds.height > 0 ? (event.clientY - bounds.top) / bounds.height : 0.5;
    return wbsDropPositionFromRatio(ratio);
  };

  const canDropWbs = (draggedId: string, target: WbsTask, position: WbsDropPosition): boolean => {
    const rootIds = draggedWbsRoots(draggedId);
    const movedTreeIds = draggedWbsTreeIds(draggedId);
    if (!rootIds.length || movedTreeIds.has(target.id)) return false;
    if (rootIds.some((taskId) => wbsStructureLockedTreeIds.has(taskId))) return false;
    const targetParentId = position === 'inside' ? target.id : target.parent_task_id;
    if (position === 'inside' && wbsStructureLockedTreeIds.has(target.id)) return false;
    return !wbs.some(
      (task) => task.parent_task_id === targetParentId && task.structure_locked && !movedTreeIds.has(task.id),
    );
  };

  const startWbsDrag = (event: ReactDragEvent<HTMLSpanElement>, task: WbsTask) => {
    if (
      moveSaving
      || task.structure_locked
      || draggedWbsRoots(task.id).some((taskId) => wbsStructureLockedTreeIds.has(taskId))
      || !canEdit
      || isExample
    ) {
      event.preventDefault();
      message.warning(t('proj.wbs.dragLockedTree'));
      return;
    }
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', task.id);
    setDraggingWbsId(task.id);
    setWbsDropTarget(null);
  };

  const allowWbsDrop = (event: ReactDragEvent<HTMLTableRowElement>, target: WbsTask) => {
    if (!draggingWbsId || moveSaving) return;
    const position = wbsDropPosition(event);
    if (!canDropWbs(draggingWbsId, target, position)) {
      setWbsDropTarget(null);
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setWbsDropTarget((current) => (
      current?.id === target.id && current.position === position ? current : { id: target.id, position }
    ));
  };

  const dropWbs = (event: ReactDragEvent<HTMLTableRowElement>, target: WbsTask) => {
    event.preventDefault();
    event.stopPropagation();
    if (!draggingWbsId || moveSaving) return;
    const position = wbsDropTarget?.id === target.id ? wbsDropTarget.position : wbsDropPosition(event);
    if (!canDropWbs(draggingWbsId, target, position)) {
      setDraggingWbsId(null);
      setWbsDropTarget(null);
      return;
    }
    const rootIds = draggedWbsRoots(draggingWbsId);
    const movedTreeIds = draggedWbsTreeIds(draggingWbsId);
    const destination = resolveWbsDropDestination(wbs, movedTreeIds, target.id, position);
    if (!destination) return;
    void moveWbsTasks(rootIds, destination.parentTaskId, destination.beforeTaskId);
  };

  /** 完成度可编辑：有 projects.edit 或本人是任务负责人；示例数据一律只读 */
  const canChangeProgress = (task: WbsTask): boolean =>
    !isExample && (canEdit || (!!user?.person_id && user.person_id === task.assignee));

  // ---------- 成本 ----------
  const [costModal, setCostModal] = useState<{ mode: 'create' | 'edit'; cost?: CostEntry } | null>(null);
  const [costSaving, setCostSaving] = useState(false);
  const [costForm] = Form.useForm();
  const [budgetModal, setBudgetModal] = useState<{ mode: 'create' | 'edit'; item?: ProjectBudgetItem } | null>(null);
  const [budgetForm] = Form.useForm();
  const [effortModal, setEffortModal] = useState<{ mode: 'create' | 'edit'; entry?: ProjectEffortEntry } | null>(null);
  const [effortForm] = Form.useForm();
  const [investmentSaving, setInvestmentSaving] = useState(false);

  const openCostModal = (mode: 'create' | 'edit', cost?: CostEntry) => {
    costForm.resetFields();
    if (mode === 'edit' && cost) {
      costForm.setFieldsValue({
        entry_date: dayjs(cost.entry_date),
        amount_cny: Number(cost.amount_cny),
        category: cost.category,
        cost_type: cost.cost_type,
        supplier: cost.supplier ?? undefined,
        note: cost.note ?? undefined,
      });
    }
    setCostModal({ mode, cost });
  };

  const submitCost = async () => {
    if (!costModal) return;
    const v = await costForm.validateFields();
    setCostSaving(true);
    try {
      const payload = {
        entry_date: (v.entry_date as Dayjs).format('YYYY-MM-DD'),
        amount_cny: v.amount_cny,
        category: v.category,
        cost_type: v.cost_type,
        supplier: v.supplier || null,
        note: v.note || null,
      };
      if (costModal.mode === 'edit' && costModal.cost) {
        await api.patch(`/projects/${id}/costs/${costModal.cost.id}`, payload);
        message.success(t('proj.costUpdated'));
      } else {
        await api.post(`/projects/${id}/costs`, payload);
        message.success(t('proj.costAdded'));
      }
      setCostModal(null);
      void loadCosts();
      void loadDetail();
      void loadInvestment();
    } catch {
      // 已统一提示
    } finally {
      setCostSaving(false);
    }
  };

  const deleteCost = async (c: CostEntry) => {
    try {
      await api.delete(`/costs/${c.id}`);
      message.success(t('proj.costDeleted'));
      void loadCosts();
      void loadDetail();
      void loadInvestment();
    } catch {
      // 已统一提示
    }
  };

  const openBudgetModal = (mode: 'create' | 'edit', item?: ProjectBudgetItem) => {
    budgetForm.resetFields();
    if (mode === 'edit' && item) {
      budgetForm.setFieldsValue({
        category: item.category,
        name: item.name,
        amount_cny: Number(item.amount_cny),
        note: item.note ?? undefined,
      });
    }
    setBudgetModal({ mode, item });
  };

  const submitBudgetItem = async () => {
    if (!budgetModal) return;
    const values = await budgetForm.validateFields();
    setInvestmentSaving(true);
    try {
      if (budgetModal.mode === 'edit' && budgetModal.item) {
        await api.patch(`/projects/${id}/budget-items/${budgetModal.item.id}`, values);
      } else {
        await api.post(`/projects/${id}/budget-items`, values);
      }
      message.success(t('proj.investment.saved'));
      setBudgetModal(null);
      void loadInvestment();
    } finally {
      setInvestmentSaving(false);
    }
  };

  const openEffortModal = (mode: 'create' | 'edit', entry?: ProjectEffortEntry) => {
    effortForm.resetFields();
    if (mode === 'edit' && entry) {
      effortForm.setFieldsValue({
        person_id: entry.person_id,
        work_date: dayjs(entry.work_date),
        role_type: entry.role_type,
        effort_days: Number(entry.effort_days),
        standard_rate_cny_per_day: entry.standard_rate_cny_per_day == null ? undefined : Number(entry.standard_rate_cny_per_day),
        note: entry.note ?? undefined,
      });
    }
    setEffortModal({ mode, entry });
  };

  const submitEffortEntry = async () => {
    if (!effortModal) return;
    const values = await effortForm.validateFields();
    setInvestmentSaving(true);
    try {
      const payload = {
        ...values,
        work_date: (values.work_date as Dayjs).format('YYYY-MM-DD'),
        standard_rate_cny_per_day: values.standard_rate_cny_per_day ?? null,
      };
      if (effortModal.mode === 'edit' && effortModal.entry) {
        await api.patch(`/projects/${id}/effort-entries/${effortModal.entry.id}`, payload);
      } else {
        await api.post(`/projects/${id}/effort-entries`, payload);
      }
      message.success(t('proj.investment.saved'));
      setEffortModal(null);
      void loadInvestment();
    } finally {
      setInvestmentSaving(false);
    }
  };

  const deleteBudgetItem = async (row: ProjectBudgetItem) => {
    await api.delete(`/project-budget-items/${row.id}`);
    message.success(t('proj.investment.deleted'));
    void loadInvestment();
  };

  const deleteEffortEntry = async (row: ProjectEffortEntry) => {
    await api.delete(`/project-effort-entries/${row.id}`);
    message.success(t('proj.investment.deleted'));
    void loadInvestment();
  };

  // ---------- 风险 ----------
  const [riskModal, setRiskModal] = useState<{ mode: 'create' | 'edit'; risk?: Risk } | null>(null);
  const [riskSaving, setRiskSaving] = useState(false);
  const [riskForm] = Form.useForm();
  const [riskScope, setRiskScope] = useState<'open' | 'all' | 'closed'>('open');
  const [riskMatrixFilter, setRiskMatrixFilter] = useState<{ probability: RiskGrade; impact: RiskGrade } | null>(null);

  const openRisks = useMemo(() => risks.filter((r) => r.status === '开放'), [risks]);
  const closedRisks = useMemo(() => risks.filter((r) => r.status === '已关闭'), [risks]);
  const urgentRiskCount = useMemo(
    () => risks.filter((r) => r.status === '开放' && (r.probability === '高' || r.impact === '高')).length,
    [risks],
  );

  const scopeRisks = useMemo(() => {
    if (riskScope === 'open') return openRisks;
    if (riskScope === 'closed') return closedRisks;
    return risks;
  }, [riskScope, openRisks, closedRisks, risks]);

  const filteredRisks = useMemo(() => {
    return scopeRisks.filter((r) => {
      if (riskMatrixFilter) {
        if (r.probability !== riskMatrixFilter.probability || r.impact !== riskMatrixFilter.impact) {
          return false;
        }
      }
      return true;
    });
  }, [scopeRisks, riskMatrixFilter]);

  const openRiskModal = (mode: 'create' | 'edit', risk?: Risk) => {
    riskForm.resetFields();
    if (mode === 'edit' && risk) {
      riskForm.setFieldsValue({
        title: risk.title,
        probability: risk.probability,
        impact: risk.impact,
        mitigation: risk.mitigation ?? undefined,
        status: risk.status,
      });
    }
    setRiskModal({ mode, risk });
  };

  const submitRisk = async () => {
    if (!riskModal) return;
    const v = await riskForm.validateFields();
    setRiskSaving(true);
    try {
      if (riskModal.mode === 'edit' && riskModal.risk) {
        await api.patch(`/risks/${riskModal.risk.id}`, {
          title: v.title,
          probability: v.probability,
          impact: v.impact,
          mitigation: v.mitigation || null,
          status: v.status,
        });
        message.success(t('proj.riskUpdated'));
      } else {
        await api.post(`/projects/${id}/risks`, {
          title: v.title,
          probability: v.probability,
          impact: v.impact,
          mitigation: v.mitigation || null,
        });
        message.success(t('proj.riskAdded'));
      }
      setRiskModal(null);
      void loadRisks();
      void loadDetail();
    } catch {
      // 已统一提示
    } finally {
      setRiskSaving(false);
    }
  };

  // ---------- 渲染 ----------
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
        <Typography.Text type="secondary">{t('proj.notFound')}</Typography.Text>
      </Card>
    );
  }

  // ----- 概述：章程信息分段 -----
  const orgMemberColumns: ColumnsType<ProjectOrgEntry> = [
    { title: t('proj.charter.col.name'), dataIndex: 'name', width: 140 },
    { title: t('proj.charter.col.role'), dataIndex: 'role', width: 180, render: (v) => v || '-' },
    { title: t('proj.charter.col.duty'), dataIndex: 'duty', render: (v) => v || '-' },
  ];
  const stakeholderColumns: ColumnsType<ProjectOrgEntry> = [
    { title: t('proj.charter.col.name'), dataIndex: 'name', width: 140 },
    { title: t('proj.charter.col.sRole'), dataIndex: 'role', width: 180, render: (v) => v || '-' },
    { title: t('proj.charter.col.concern'), dataIndex: 'duty', render: (v) => v || '-' },
  ];
  const renderOrgTable = (rows: ProjectOrgEntry[], columns: ColumnsType<ProjectOrgEntry>) =>
    rows.length === 0 ? (
      <Typography.Text type="secondary">-</Typography.Text>
    ) : (
      <Table<ProjectOrgEntry>
        size="small"
        rowKey={(_, i) => i ?? 0}
        columns={columns}
        dataSource={rows}
        pagination={false}
      />
    );

  const charterCard = (
    <Card title={t('proj.charter.section')} size="small">
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <CharterSection title={t('proj.charter.background')}>
          <CharterText value={detail.background} />
        </CharterSection>
        <CharterSection title={t('proj.charter.goals')}>
          <CharterText value={detail.goals} />
        </CharterSection>
        <CharterSection title={t('proj.charter.scope')}>
          <Row gutter={[16, 12]}>
            <Col xs={24} md={12}>
              <Typography.Text type="secondary">
                <span style={{ color: '#52c41a', marginRight: 4 }}>✔</span>
                {t('proj.charter.scopeIn')}
              </Typography.Text>
              <div style={{ marginTop: 4 }}>
                <CharterText value={detail.scope_in} />
              </div>
            </Col>
            <Col xs={24} md={12}>
              <Typography.Text type="secondary">
                <span style={{ color: '#ff4d4f', marginRight: 4 }}>✘</span>
                {t('proj.charter.scopeOut')}
              </Typography.Text>
              <div style={{ marginTop: 4 }}>
                <CharterText value={detail.scope_out} />
              </div>
            </Col>
          </Row>
        </CharterSection>
        <CharterSection title={t('proj.charter.budgetRes')}>
          <Space direction="vertical" size={4} style={{ width: '100%' }}>
            <span>
              <Typography.Text type="secondary" style={{ marginRight: 8 }}>
                {t('proj.d.budget')}
              </Typography.Text>
              {fmt10k(detail.budget_10k)}
            </span>
            <CharterText value={detail.resource_note} />
          </Space>
        </CharterSection>
        <CharterSection title={t('proj.charter.org')}>
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            <span>
              <Typography.Text type="secondary" style={{ marginRight: 8 }}>
                {t('proj.pm')}
              </Typography.Text>
              {detail.pm_name ? <Tag color="blue">{detail.pm_name}</Tag> : '-'}
            </span>
            <div>
              <Typography.Text type="secondary">{t('proj.charter.members')}</Typography.Text>
              <div style={{ marginTop: 4 }}>{renderOrgTable(detail.org_members ?? [], orgMemberColumns)}</div>
            </div>
            <div>
              <Typography.Text type="secondary">{t('proj.charter.stakeholders')}</Typography.Text>
              <div style={{ marginTop: 4 }}>{renderOrgTable(detail.stakeholders ?? [], stakeholderColumns)}</div>
            </div>
          </Space>
        </CharterSection>
        {detail.description && (
          <CharterSection title={t('proj.charter.other')}>
            <CharterText value={detail.description} />
          </CharterSection>
        )}
      </Space>
    </Card>
  );

  // ----- 概述 -----
  const overviewTab = (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* 项目关键效能态势脉冲 */}
      <div className="ticket-stats-strip">
        <div className="ticket-stat-chip">
          <span className="ticket-stat-chip__label">整体推进进度</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
            <span className="ticket-stat-chip__value font-mono" style={{ color: '#2563eb' }}>
              {detail.progress ?? 0}%
            </span>
            <HealthDot health={detail.health} />
          </div>
        </div>
        <div className="ticket-stat-chip">
          <span className="ticket-stat-chip__label">预算执行达成</span>
          <span className="ticket-stat-chip__value font-mono" style={{ color: detail.budget_usage != null && detail.budget_usage > 100 ? '#ef4444' : '#10b981' }}>
            {fmtPct(detail.budget_usage)}
          </span>
        </div>
        <div className="ticket-stat-chip">
          <span className="ticket-stat-chip__label">效能指标 SPI / CPI</span>
          <span className="ticket-stat-chip__value font-mono">
            {detail.spi ?? '-'} / {detail.cpi ?? '-'}
          </span>
        </div>
        <div className="ticket-stat-chip">
          <span className="ticket-stat-chip__label">进度偏差 (Deviation)</span>
          <span className="ticket-stat-chip__value font-mono" style={{ color: (detail.deviation ?? 0) > 15 ? '#ef4444' : '#64748b' }}>
            {detail.deviation == null ? '-' : `${detail.deviation}%`}
          </span>
        </div>
        <div className="ticket-stat-chip">
          <span className="ticket-stat-chip__label">逾期里程碑 / 开放风险</span>
          <span className="ticket-stat-chip__value font-mono" style={{ color: (detail.milestone_overdue > 0 || detail.red_risks > 0) ? '#ef4444' : '#64748b' }}>
            {detail.milestone_overdue > 0 ? `逾期 ${detail.milestone_overdue}` : '0'} / {detail.open_risks ?? 0}
          </span>
        </div>
      </div>

      <Card title={t('proj.basicInfo')} size="small" className="bezel-card">
        <Descriptions column={2} size="small" bordered>
          <Descriptions.Item label={t('proj.pm')}>{detail.pm_name ?? '-'}</Descriptions.Item>
          <Descriptions.Item label={t('proj.belongPortfolio')}>{detail.portfolio_name ?? '-'}</Descriptions.Item>
          <Descriptions.Item label={t('proj.planned')} contentStyle={{ whiteSpace: 'nowrap' }}>
            {detail.planned_start} ~ {detail.planned_end}
          </Descriptions.Item>
          <Descriptions.Item label={t('proj.d.actual')} contentStyle={{ whiteSpace: 'nowrap' }}>
            {detail.actual_start ?? '-'} ~ {detail.actual_end ?? '-'}
          </Descriptions.Item>
          <Descriptions.Item label={t('proj.d.budget')}>{fmt10k(detail.budget_10k)}</Descriptions.Item>
          <Descriptions.Item label={t('proj.d.actualCost')}>{fmt10k(detail.actual_cost_10k)}</Descriptions.Item>
          <Descriptions.Item label={t('proj.d.budgetUsageRate')}>
            <span style={detail.budget_usage != null && detail.budget_usage > 100 ? { color: '#ff4d4f' } : undefined}>
              {fmtPct(detail.budget_usage)}
            </span>
          </Descriptions.Item>
          <Descriptions.Item label="SPI / CPI">
            {detail.spi ?? '-'} / {detail.cpi ?? '-'}
          </Descriptions.Item>
          <Descriptions.Item label={t('proj.d.deviation')}>
            {detail.deviation == null ? (
              '-'
            ) : (
              <span style={detail.deviation > 15 ? { color: '#ff4d4f' } : undefined}>
                {t('proj.pctPoints', { n: detail.deviation })}
              </span>
            )}
          </Descriptions.Item>
          <Descriptions.Item label={t('proj.d.taskMsRisk')}>
            {t('proj.ov.tasks', { done: detail.task_done, total: detail.task_total })} ·{' '}
            {t('proj.ov.milestones', { n: detail.milestone_total })}
            {detail.milestone_overdue > 0 && (
              <span style={{ color: '#ff4d4f' }}>{t('proj.ov.overdueParen', { n: detail.milestone_overdue })}</span>
            )}
            {' '}· {t('proj.ov.openRisks', { n: detail.open_risks })}
            {detail.red_risks > 0 && (
              <span style={{ color: '#ff4d4f' }}>{t('proj.ov.redParen', { n: detail.red_risks })}</span>
            )}
          </Descriptions.Item>
        </Descriptions>
      </Card>

      {charterCard}

      <Card
        title={
          <Space size={8}>
            <span>{t('proj.latestUpdate')}</span>
            {projectUpdates.length > 0 && (
              <Tag color="blue" style={{ margin: 0, fontSize: 11 }}>
                {projectUpdates.length} 条
              </Tag>
            )}
          </Space>
        }
        size="small"
        className="bezel-card"
        extra={
          canEdit && !isExample ? (
            <Button
              type="link"
              size="small"
              icon={<EditOutlined />}
              onClick={() => {
                setUpdateText(detail.latest_update ?? '');
                setUpdateModalOpen(true);
              }}
            >
              {t('common.edit')}
            </Button>
          ) : null
        }
      >
        {projectUpdates.length === 0 ? (
          <Typography.Text type="secondary">{t('proj.noUpdate')}</Typography.Text>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {projectUpdates.map((item, idx) => (
              <div
                key={idx}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                  padding: '8px 12px',
                  background: '#f8fafc',
                  border: '1px solid #f1f5f9',
                  borderRadius: 6,
                  fontSize: 13,
                  lineHeight: 1.6,
                  color: '#1e293b',
                }}
              >
                <span
                  style={{
                    display: 'inline-block',
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: '#2563eb',
                    marginTop: 7,
                    flexShrink: 0,
                  }}
                />
                <span style={{ flex: 1, wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>{item}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title={t('proj.linkedReq')} size="small">
        {(detail.linked_requirements ?? []).length === 0 ? (
          <Typography.Text type="secondary">{t('proj.noLinkedReq')}</Typography.Text>
        ) : (
          <Space direction="vertical" size={4} style={{ width: '100%' }}>
            {(detail.linked_requirements ?? []).map((r) => (
              <div key={r.id}>
                <Space size={8}>
                  <Link to={`/requirements/${r.id}`}>{r.requirement_code}</Link>
                  <span>{r.title}</span>
                  {r.moscow && <Tag>{et.moscow(r.moscow)}</Tag>}
                  <Tag>{r.status_name}</Tag>
                </Space>
                {r.relation_reason && (
                  <Typography.Text type="secondary" style={{ display: 'block', marginTop: 2 }}>
                    {r.relation_reason}
                  </Typography.Text>
                )}
              </div>
            ))}
          </Space>
        )}
      </Card>

      <Card title={t('proj.progress')} size="small">
        {detail.progress == null ? (
          <Typography.Text type="secondary">{t('proj.noWbsProgress')}</Typography.Text>
        ) : (
          <>
            <Progress percent={detail.progress} format={(p) => `${p ?? 0}%`} />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('proj.plannedProgress', { pct: fmtPct(detail.planned_progress) })}
              {detail.deviation != null && ` · ${t('proj.deviationSuffix', { n: detail.deviation })}`}
              {detail.spi != null && ` · ${t('proj.spiSuffix', { v: detail.spi })}`}
            </Typography.Text>
          </>
        )}
      </Card>

      <RecordRelationsPanel
        entityType="project"
        entityId={detail.id}
        excludeRelationTypes={['converted_to_project']}
        hideWhenEmpty
      />
    </Space>
  );

  // ----- 进度 -----
  // 里程碑跟踪（派生只读，来自 WBS is_milestone=true）
  const mtColumns: ColumnsType<MilestoneTrackingRow> = [
    { title: t('proj.mt.col.code'), dataIndex: 'wbs_code', width: 100 },
    { title: t('proj.mt.col.name'), dataIndex: 'name', ellipsis: true },
    { title: t('proj.mt.col.stage'), dataIndex: 'stage', width: 120, render: (v) => v || '-' },
    { title: t('proj.mt.col.assignee'), dataIndex: 'assignee_name', width: 110, render: (v) => v || '-' },
    { title: t('proj.mt.col.plannedEnd'), dataIndex: 'end_date', width: 120, onCell: () => ({ className: 'cell-nowrap' }) },
    { title: t('proj.mt.col.actualEnd'), dataIndex: 'actual_end', width: 120, onCell: () => ({ className: 'cell-nowrap' }), render: (v) => v || '-' },
    {
      title: t('proj.mt.col.deviation'),
      dataIndex: 'schedule_deviation',
      width: 110,
      align: 'center',
      render: (v: number | null) => renderDeviation(v),
    },
    {
      title: t('common.status'),
      dataIndex: 'status',
      width: 100,
      render: (v: WbsStatus) => <WbsStatusTag status={v} label={et.wbsStatus(v)} />,
    },
  ];

  const wbsColumns: ColumnsType<WbsNode> = [
    {
      title: t('proj.wbs.col.stage'),
      dataIndex: 'stage',
      width: 64,
      className: 'wbs-table__stage-cell',
      render: (v, r) => (
        <Space size={4}>
          {!isExample && canEdit && (
            <Tooltip title={wbsStructureLockedTreeIds.has(r.id) ? t('proj.wbs.structureLocked') : t('proj.wbs.dragHandle')}>
              <span
                draggable={!moveSaving && !wbsStructureLockedTreeIds.has(r.id)}
                aria-label={t('proj.wbs.dragHandle')}
                onDragStart={(event) => startWbsDrag(event, r)}
                onDragEnd={() => {
                  setDraggingWbsId(null);
                  setWbsDropTarget(null);
                }}
                style={{ cursor: wbsStructureLockedTreeIds.has(r.id) ? 'not-allowed' : 'grab', color: '#8c8c8c', display: 'inline-flex' }}
              >
                <HolderOutlined />
              </span>
            </Tooltip>
          )}
          <span>{v || '-'}</span>
        </Space>
      ),
    },
    { title: t('proj.wbs.col.code'), dataIndex: 'wbs_code', width: 90 },
    {
      title: t('proj.wbs.col.name'),
      dataIndex: 'name',
      width: 200,
      ellipsis: true,
      render: (v: string) => (
        v ? (
          <Tooltip title={v} placement="topLeft">
            <span style={{ maxWidth: 190, display: 'inline-block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {v}
            </span>
          </Tooltip>
        ) : '-'
      ),
    },
    {
      title: t('proj.wbs.col.wbsDict'),
      dataIndex: 'wbs_dict',
      width: 200,
      ellipsis: true,
      render: (v: string | null) => (
        v ? (
          <Tooltip title={v} placement="topLeft">
            <div
              style={{
                maxWidth: 200,
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
                wordBreak: 'break-word',
                whiteSpace: 'normal',
                lineHeight: 1.4,
                fontSize: 12,
                color: '#334155',
              }}
            >
              {v}
            </div>
          </Tooltip>
        ) : '-'
      ),
    },
    {
      title: t('proj.wbs.col.deliverable'),
      dataIndex: 'deliverable',
      width: 160,
      ellipsis: true,
      render: (v: string | null) => (
        v ? (
          <Tooltip title={v} placement="topLeft">
            <div
              style={{
                maxWidth: 160,
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
                wordBreak: 'break-word',
                whiteSpace: 'normal',
                lineHeight: 1.4,
                fontSize: 12,
              }}
            >
              {v}
            </div>
          </Tooltip>
        ) : '-'
      ),
    },
    { title: t('proj.wbs.col.assignee'), dataIndex: 'assignee_name', width: 100, render: (v) => v || '-' },
    {
      title: t('proj.wbs.col.milestone'),
      dataIndex: 'is_milestone',
      width: 90,
      align: 'center',
      render: (v: boolean) =>
        v ? (
          <Tag color="blue" style={{ fontWeight: 700 }}>
            {t('proj.yes')}
          </Tag>
        ) : (
          <Typography.Text type="secondary">{t('proj.no')}</Typography.Text>
        ),
    },
    {
      title: t('proj.wbs.col.predecessors'),
      dataIndex: 'predecessor_codes',
      width: 130,
      ellipsis: true,
      render: (v: string[] | null) => (v?.length ? v.join('、') : '-'),
    },
    { title: t('proj.wbs.col.plannedStart'), dataIndex: 'start_date', width: 120, onCell: () => ({ className: 'cell-nowrap' }) },
    { title: t('proj.wbs.col.plannedEnd'), dataIndex: 'end_date', width: 120, onCell: () => ({ className: 'cell-nowrap' }) },
    { title: t('proj.wbs.col.actualStart'), dataIndex: 'actual_start', width: 120, onCell: () => ({ className: 'cell-nowrap' }), render: (v) => v || '-' },
    { title: t('proj.wbs.col.actualEnd'), dataIndex: 'actual_end', width: 120, onCell: () => ({ className: 'cell-nowrap' }), render: (v) => v || '-' },
    {
      title: t('proj.wbs.col.deviation'),
      dataIndex: 'schedule_deviation',
      width: 120,
      align: 'center',
      render: (v: number | null) => renderDeviation(v),
    },
    {
      title: t('proj.wbs.col.progress'),
      dataIndex: 'progress',
      width: 110,
      render: (v: number, r) =>
        canChangeProgress(r) ? (
          <WbsProgressEditor
            value={v}
            customLabel={t('proj.wbs.progressCustom')}
            aggregateLabel={t('proj.wbs.progressAggregate')}
            cascadeLabel={t('proj.wbs.progressCascade')}
            hasChildren={Boolean(r.children?.length)}
            onChange={(p) => void changeTaskProgress(r, p)}
          />
        ) : (
          `${v}%`
        ),
    },
    {
      title: t('common.status'),
      dataIndex: 'status',
      width: 100,
      render: (v: WbsStatus) => <WbsStatusTag status={v} label={et.wbsStatus(v)} />,
    },
    {
      title: t('proj.wbs.col.remarks'),
      dataIndex: 'remarks',
      width: 150,
      ellipsis: true,
      render: (v: string | null, r: WbsTask) => (
        <WbsInlineRemarksEditor
          value={v}
          editable={canEdit}
          onSave={(val) => void changeTaskRemarks(r, val)}
        />
      ),
    },
    ...(canEdit || canDeleteExamples
      ? [
          {
            title: t('common.actions'),
            key: 'action',
            width: 120,
            fixed: 'right' as const,
            className: 'wbs-table__action-cell',
            render: (_: unknown, r: WbsNode) => (
              <Space size={0}>
                {!isExample && canEdit && (
                  <>
                    <Tooltip title={t('common.edit')}>
                      <Button
                        type="text"
                        size="small"
                        className="sortable-table__action-icon-button"
                        icon={<EditOutlined />}
                        aria-label={t('common.edit')}
                        onClick={() => openTaskModal('edit', r)}
                      />
                    </Tooltip>
                    {r.structure_locked ? (
                      <Tooltip title={t('proj.wbs.structureLocked')}>
                        <span>
                          <Button
                            type="text"
                            size="small"
                            className="sortable-table__action-icon-button"
                            icon={<PlusOutlined />}
                            aria-label={t('proj.addSubtask')}
                            disabled
                          />
                        </span>
                      </Tooltip>
                    ) : (
                      <Tooltip title={t('proj.addSubtask')}>
                        <Button
                          type="text"
                          size="small"
                          className="sortable-table__action-icon-button"
                          icon={<PlusOutlined />}
                          aria-label={t('proj.addSubtask')}
                          onClick={() => openTaskModal('create', undefined, r)}
                        />
                      </Tooltip>
                    )}
                    {r.structure_locked ? (
                      <Tooltip title={t('proj.wbs.structureLocked')}>
                        <span>
                          <Button
                            type="text"
                            size="small"
                            className="sortable-table__action-icon-button"
                            icon={<SwapOutlined />}
                            aria-label={t('proj.wbs.adjustStructure')}
                            disabled
                          />
                        </span>
                      </Tooltip>
                    ) : (
                      <Tooltip title={t('proj.wbs.adjustStructure')}>
                        <Button
                          type="text"
                          size="small"
                          className="sortable-table__action-icon-button"
                          icon={<SwapOutlined />}
                          aria-label={t('proj.wbs.adjustStructure')}
                          onClick={() => openMoveTask(r)}
                        />
                      </Tooltip>
                    )}
                  </>
                )}
                {!r.completed_locked && ((!isExample && canEdit) || canDeleteExamples) ? (
                  <Popconfirm title={t('proj.confirmDeleteTask')} onConfirm={() => void deleteTask(r)}>
                    <Tooltip title={t('common.delete')}>
                      <Button
                        type="text"
                        size="small"
                        danger
                        className="sortable-table__action-icon-button"
                        icon={<DeleteOutlined />}
                        aria-label={t('common.delete')}
                      />
                    </Tooltip>
                  </Popconfirm>
                ) : (canEdit || canDeleteExamples) ? (
                  <Tooltip title={t('proj.wbs.completedLocked')}>
                    <span>
                      <Button
                        type="text"
                        size="small"
                        danger
                        disabled
                        className="sortable-table__action-icon-button"
                        icon={<DeleteOutlined />}
                        aria-label={t('common.delete')}
                      />
                    </span>
                  </Tooltip>
                ) : null}
              </Space>
            ),
          } as ColumnsType<WbsNode>[number],
        ]
      : []),
  ];

  const progressTab = (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* 阶段演进态势与导入工具条 */}
      <Card size="small" className="bezel-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: phaseTasks.length > 0 ? 12 : 0 }}>
          <Space wrap size={10}>
            <span style={{ fontWeight: 600, fontSize: 13, color: '#0f172a' }}>{t('proj.phaseProgress')}</span>
            <Tag color="blue" style={{ margin: 0 }}>{phaseTasks.length} 个推进阶段</Tag>
          </Space>
          {canEdit && (
            <Space wrap size={8}>
              <ImportButtons
                templateUrl="/project-progress/template"
                importUrl={`/projects/${id}/import-progress`}
                onDone={() => {
                  void loadWbs();
                  void loadMilestones();
                  void loadMilestoneTracking();
                  void loadDetail();
                }}
                buttonText={t('proj.importWbsMs')}
              />
              <WbsRoundtripButtons
                exportUrl={`/projects/${id}/wbs/export`}
                previewUrl={`/projects/${id}/wbs/import/preview`}
                commitUrl={`/projects/${id}/wbs/import/commit`}
                onDone={() => {
                  void loadWbs();
                  void loadMilestones();
                  void loadMilestoneTracking();
                  void loadDetail();
                }}
              />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t('proj.importHint')}
              </Typography.Text>
            </Space>
          )}
        </div>

        {phaseTasks.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('proj.phaseEmpty')} />
        ) : (
          <div style={{ overflowX: 'auto', padding: '8px 4px 4px' }}>
            <div style={{ position: 'relative', minWidth: Math.max(phaseTasks.length * 180, 640), padding: '0 24px' }}>
              <div style={{ position: 'absolute', left: 42, right: 42, top: 16, height: 2, background: '#e2e8f0' }} />
              <Space size={0} style={{ position: 'relative', width: '100%', justifyContent: 'space-between' }}>
                {phaseTasks.map((phase) => (
                  <div key={phase.id} style={{ width: 160, textAlign: 'center' }}>
                    <div style={{ width: 14, height: 14, margin: '0 auto 8px', borderRadius: '50%', background: WBS_TAG_COLORS[phase.status] === 'success' ? '#10b981' : '#2563eb', border: '2px solid #fff', boxShadow: '0 0 0 1px #93c5fd' }} />
                    <Typography.Text strong ellipsis={{ tooltip: phase.name }}>{phase.name}</Typography.Text>
                    <div style={{ marginTop: 6 }}>
                      <Progress percent={phase.progress} size="small" status={phase.status === '已延期' ? 'exception' : undefined} />
                    </div>
                    <WbsStatusTag status={phase.status} label={et.wbsStatus(phase.status)} />
                  </div>
                ))}
              </Space>
            </div>
          </div>
        )}
      </Card>

      {/* 进度全景模式分段控制 */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <Segmented<'all' | 'wbs' | 'milestones' | 'deliverables'>
          value={progressViewMode}
          onChange={setProgressViewMode}
          options={[
            { label: '全景纵览 (全部平铺)', value: 'all' },
            { label: `WBS 任务清单 (${wbs.length})`, value: 'wbs' },
            { label: `关键里程碑 (${milestoneTracking.length})`, value: 'milestones' },
            { label: `阶段交付物 (${deliverables.length})`, value: 'deliverables' },
          ]}
        />
        <Button
          size="small"
          type="text"
          onClick={() => setGanttExpanded((v) => !v)}
        >
          {ganttExpanded ? '收起甘特图' : '展开甘特图'}
        </Button>
      </div>

      {/* 甘特图全景（支持折叠/展开） */}
      {(progressViewMode === 'all' || progressViewMode === 'wbs') && ganttExpanded && (
        <Card
          title={
            <Space size={8}>
              <span>{t('proj.gantt')}</span>
              <Tag color="cyan" style={{ margin: 0 }}>全景时间线</Tag>
            </Space>
          }
          size="small"
          className="bezel-card"
          extra={
            <Button
              size="small"
              type="text"
              onClick={() => setGanttExpanded(false)}
            >
              收起甘特图
            </Button>
          }
        >
          <GanttChart
            tasks={wbs}
            rangeStart={detail.planned_start}
            rangeEnd={detail.planned_end}
          />
        </Card>
      )}

      {/* 关键里程碑卡点 (100% 全宽，杜绝侧边挤压) */}
      {(progressViewMode === 'all' || progressViewMode === 'milestones') && (
        <Card
          title={
            <Space size={8}>
              <span>{t('proj.mtTitle')}</span>
              <Tag color={milestoneTracking.some((m) => m.status === '已延期') ? 'error' : 'processing'} style={{ margin: 0 }}>
                {milestoneTracking.filter((m) => m.status === '已完成').length} / {milestoneTracking.length} 达成
              </Tag>
            </Space>
          }
          size="small"
          className="bezel-card"
        >
          <Alert type="info" showIcon message={t('proj.mtAlert')} style={{ marginBottom: 12, fontSize: 12 }} />
          <StickyTable<MilestoneTrackingRow>
            size="small"
            rowKey="id"
            columns={mtColumns}
            dataSource={milestoneTracking}
            pagination={false}
            sticky
            scroll={{ x: 'max-content' }}
            locale={{ emptyText: t('proj.emptyMt') }}
          />
        </Card>
      )}

      {/* WBS 任务工作台 (100% 全宽，享受完整宽屏视口) */}
      {(progressViewMode === 'all' || progressViewMode === 'wbs') && (
        <Card
          title={
            <Space size={8}>
              <span>{t('proj.wbsTasks')}</span>
              <Tag color="blue" style={{ margin: 0 }}>{wbs.length} 项</Tag>
            </Space>
          }
          size="small"
          className="bezel-card"
          extra={
            canEdit && (
              <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => openTaskModal('create')}>
                {t('proj.newTask')}
              </Button>
            )
          }
        >
          <Alert type="info" showIcon message={t('proj.wbs.structureHint')} style={{ marginBottom: 12 }} />
          <BatchDeleteToolbar
            endpoint={id ? `/projects/${id}/wbs/batch-delete` : undefined}
            selectedIds={selectedWbsIds}
            entityName={t('proj.wbsTasks')}
            onCompleted={() => {
              setSelectedWbsIds([]);
              void Promise.all([loadWbs(), loadMilestones(), loadMilestoneTracking(), loadDetail()]);
            }}
          />
          <StickyTable<WbsNode>
            size="small"
            rowKey="id"
            columns={wbsColumns}
            dataSource={wbsTree}
            pagination={false}
            sticky
            scroll={{ x: 'max-content' }}
            freezeColumns={3}
            resizable
            rowResizable
            storageKey={`project-wbs-layout-v3:${id}`}
            rowSelection={{
              selectedRowKeys: selectedWbsIds,
              checkStrictly: true,
              preserveSelectedRowKeys: true,
              onSelect: (record, selected) => {
                setSelectedWbsIds((current) => toggleWbsBranchSelection(wbs, current, record.id, selected));
              },
              onSelectAll: (selected, _selectedRows, changedRows) => {
                setSelectedWbsIds((current) => changedRows.reduce(
                  (next, record) => toggleWbsBranchSelection(wbs, next, record.id, selected),
                  current,
                ));
              },
              getCheckboxProps: (record) => {
                const selectionState = wbsSelectionState(wbs, selectedWbsIds, record.id);
                return {
                  disabled: record.completed_locked || !((!isExample && canEdit) || canDeleteExamples),
                  indeterminate: selectionState.indeterminate,
                  title: record.completed_locked ? t('proj.wbs.completedLocked') : undefined,
                };
              },
            }}
            expandable={{
              expandedRowKeys: expandedKeys,
              onExpandedRowsChange: setExpandedKeys,
            }}
            onRow={(record) => ({
              onDragOver: (event) => allowWbsDrop(event, record),
              onDragLeave: (event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setWbsDropTarget(null);
              },
              onDrop: (event) => dropWbs(event, record),
            })}
            rowClassName={(record) => (
              wbsDropTarget?.id === record.id ? `wbs-table__drop-${wbsDropTarget.position}` : ''
            )}
            locale={{ emptyText: t('proj.emptyWbs') }}
          />
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
              flexWrap: 'wrap',
              marginTop: 12,
            }}
          >
            <Typography.Text type="secondary" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {t('proj.wbs.displayCount', { shown: visibleWbs.length, total: wbs.length })}
            </Typography.Text>
            <Space size={12} wrap>
              {wbsDisplayLimit !== 'all' && wbsPageResult.pageCount > 1 && (
                <Pagination
                  size="small"
                  current={wbsPageResult.page}
                  pageSize={wbsDisplayLimit}
                  total={wbs.length}
                  showSizeChanger={false}
                  showTotal={(total) => t('proj.wbs.paginationTotal', { total })}
                  onChange={setWbsPage}
                />
              )}
              <Typography.Text>{t('proj.wbs.displayRows')}</Typography.Text>
              <Select<WbsDisplayLimit>
                value={wbsDisplayLimit}
                aria-label={t('proj.wbs.displayRows')}
                style={{ width: 88 }}
                options={[
                  { value: 50, label: '50' },
                  { value: 100, label: '100' },
                  { value: 200, label: '200' },
                  { value: 'all', label: t('proj.wbs.displayAll') },
                ]}
                onChange={(value) => {
                  setWbsDisplayLimit(value);
                  setWbsPage(1);
                }}
              />
            </Space>
          </div>
        </Card>
      )}

      {/* 阶段交付物核准清单 (100% 全宽 Grid 响应式卡片流) */}
      {(progressViewMode === 'all' || progressViewMode === 'deliverables') && (
        <Card
          title={
            <Space size={8}>
              <span>阶段交付物 (DoD)</span>
              <Tag color="purple" style={{ margin: 0 }}>
                {completedDeliverables.length} / {deliverables.length} 归档
              </Tag>
            </Space>
          }
          size="small"
          className="bezel-card"
          extra={
            <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setActiveTab('docs')}>
              查看项目文档 →
            </Button>
          }
        >
          {deliverables.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无标记交付物的任务节点" />
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 12 }}>
              {deliverables.map((item) => (
                <div
                  key={item.id}
                  style={{
                    padding: '12px 14px',
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: 10,
                    fontSize: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    transition: 'border-color 0.15s ease',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 600, color: '#0f172a', fontSize: 13 }}>
                      <span style={{ color: '#2563eb', marginRight: 6 }}>{item.wbs_code}</span>
                      {item.name}
                    </span>
                    <WbsStatusTag status={item.status} label={et.wbsStatus(item.status)} />
                  </div>
                  <div style={{ color: '#334155', lineHeight: 1.5, background: '#ffffff', padding: '8px 10px', borderRadius: 6, border: '1px solid #e2e8f0' }}>
                    <span style={{ color: '#64748b', fontWeight: 500 }}>交付物要求：</span>
                    {item.deliverable}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#64748b', fontSize: 11, marginTop: 2 }}>
                    <span>阶段：{item.stage || '未指定'}</span>
                    <span>负责人：{item.assignee_name || '-'}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </Space>
  );

  // ----- 成本 -----
  const fmtCny = (value: string | number | null | undefined): string =>
    value == null ? '-' : new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 2 }).format(Number(value));
  const costColumns: ColumnsType<CostEntry> = [
    { title: t('proj.cost.col.date'), dataIndex: 'entry_date', width: 130, onCell: () => ({ className: 'cell-nowrap' }) },
    { title: t('proj.investment.category'), dataIndex: 'category', width: 110, render: (value) => t(`proj.investment.category.${value}`) },
    { title: t('proj.investment.amountCny'), dataIndex: 'amount_cny', width: 160, render: fmtCny },
    { title: t('proj.investment.costType'), dataIndex: 'cost_type', width: 110, render: (value) => t(`proj.investment.costType.${value}`) },
    { title: t('proj.investment.supplier'), dataIndex: 'supplier', width: 180, render: (v) => v || '-' },
    { title: t('proj.cost.col.note'), dataIndex: 'note', ellipsis: true, render: (v) => v || '-' },
    ...(canEdit || canDeleteExamples
      ? [
          {
            title: t('common.actions'),
            key: 'action',
            width: 112,
            render: (_: unknown, r: CostEntry) =>
              ((!isExample && canEdit) || canDeleteExamples) ? (
                <Space size={0}>
                  {!isExample && canEdit && (
                    <Tooltip title={t('common.edit')}>
                      <Button type="text" size="small" icon={<EditOutlined />} aria-label={t('common.edit')} onClick={() => openCostModal('edit', r)} />
                    </Tooltip>
                  )}
                  {((!isExample && canEdit) || canDeleteExamples) && (
                    <Popconfirm title={t('proj.confirmDeleteCost')} onConfirm={() => void deleteCost(r)}>
                      <Tooltip title={t('common.delete')}>
                        <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={t('common.delete')} />
                      </Tooltip>
                    </Popconfirm>
                  )}
                </Space>
              ) : null,
          } as ColumnsType<CostEntry>[number],
        ]
      : []),
  ];

  const budgetColumns: ColumnsType<ProjectBudgetItem> = [
    { title: t('proj.investment.category'), dataIndex: 'category', width: 120, render: (value) => t(`proj.investment.category.${value}`) },
    { title: t('proj.investment.name'), dataIndex: 'name', width: 240 },
    { title: t('proj.investment.amountCny'), dataIndex: 'amount_cny', width: 180, render: fmtCny },
    { title: t('proj.cost.col.note'), dataIndex: 'note', ellipsis: true, render: (value) => value || '-' },
    ...(canEdit ? [{ title: t('common.actions'), key: 'action', width: 112, render: (_: unknown, row: ProjectBudgetItem) => (
      <Space size={0}>
        {!isExample && (
          <Tooltip title={t('common.edit')}>
            <Button type="text" size="small" icon={<EditOutlined />} aria-label={t('common.edit')} onClick={() => openBudgetModal('edit', row)} />
          </Tooltip>
        )}
        <Popconfirm title={t('common.deleteConfirm')} onConfirm={() => void deleteBudgetItem(row)}>
          <Tooltip title={t('common.delete')}>
            <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={t('common.delete')} />
          </Tooltip>
        </Popconfirm>
      </Space>
    ) } as ColumnsType<ProjectBudgetItem>[number]] : []),
  ];

  const effortColumns: ColumnsType<ProjectEffortEntry> = [
    { title: t('proj.investment.workDate'), dataIndex: 'work_date', width: 130 },
    { title: t('proj.investment.person'), dataIndex: 'person_name', width: 150, render: (value) => value || '-' },
    { title: t('proj.investment.roleType'), dataIndex: 'role_type', width: 140, render: (value) => t(`proj.investment.role.${value}`) },
    { title: t('proj.investment.effort'), dataIndex: 'effort_days', width: 100 },
    { title: t('proj.investment.rate'), dataIndex: 'standard_rate_cny_per_day', width: 170, render: fmtCny },
    { title: t('proj.cost.col.note'), dataIndex: 'note', ellipsis: true, render: (value) => value || '-' },
    ...(canEdit ? [{ title: t('common.actions'), key: 'action', width: 112, render: (_: unknown, row: ProjectEffortEntry) => (
      <Space size={0}>
        {!isExample && (
          <Tooltip title={t('common.edit')}>
            <Button type="text" size="small" icon={<EditOutlined />} aria-label={t('common.edit')} onClick={() => openEffortModal('edit', row)} />
          </Tooltip>
        )}
        <Popconfirm title={t('common.deleteConfirm')} onConfirm={() => void deleteEffortEntry(row)}>
          <Tooltip title={t('common.delete')}>
            <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={t('common.delete')} />
          </Tooltip>
        </Popconfirm>
      </Space>
    ) } as ColumnsType<ProjectEffortEntry>[number]] : []),
  ];

  const costTab = (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* 投资态势统计脉冲条 */}
      <div className="ticket-stats-strip">
        <div className="ticket-stat-chip">
          <span className="ticket-stat-chip__label">{t('proj.investment.budgetCny')}</span>
          <span className="ticket-stat-chip__value font-mono">{fmtCny(investmentSummary?.budget_cny)}</span>
        </div>
        <div className="ticket-stat-chip">
          <span className="ticket-stat-chip__label">{t('proj.investment.incurredCny')}</span>
          <span className="ticket-stat-chip__value font-mono" style={{ color: '#2563eb' }}>{fmtCny(investmentSummary?.incurred_cost_cny)}</span>
        </div>
        <div className="ticket-stat-chip">
          <span className="ticket-stat-chip__label">{t('proj.investment.committedCny')}</span>
          <span className="ticket-stat-chip__value font-mono" style={{ color: '#7c3aed' }}>{fmtCny(investmentSummary?.committed_cost_cny)}</span>
        </div>
        <div className="ticket-stat-chip">
          <span className="ticket-stat-chip__label">{t('proj.investment.budgetExecution')}</span>
          <span
            className="ticket-stat-chip__value font-mono"
            style={{
              color:
                investmentSummary?.budget_execution_rate != null && investmentSummary.budget_execution_rate > 100
                  ? '#ef4444'
                  : investmentSummary?.budget_execution_rate != null && investmentSummary.budget_execution_rate >= 85
                  ? '#f59e0b'
                  : '#10b981',
            }}
          >
            {investmentSummary?.budget_execution_rate ?? '-'}%
          </span>
        </div>
        <div className="ticket-stat-chip">
          <span className="ticket-stat-chip__label">{t('proj.investment.effortDays')} / {t('proj.investment.effortCostCny')}</span>
          <span className="ticket-stat-chip__value font-mono">
            {investmentSummary?.effort_days ?? '-'} 人天 <span style={{ fontSize: 13, fontWeight: 500, color: '#64748b' }}>({fmtCny(investmentSummary?.effort_cost_cny)})</span>
          </span>
        </div>
      </div>

      <Card
        title={t('proj.investment.budgetItems')}
        size="small"
        className="bezel-card"
        extra={canEdit && (
          <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => openBudgetModal('create')}>
            {t('proj.investment.addBudget')}
          </Button>
        )}
      >
        <Table<ProjectBudgetItem> size="small" rowKey="id" columns={budgetColumns} dataSource={budgetItems} pagination={false} scroll={{ x: 'max-content' }} />
      </Card>

      <Card
        title={t('proj.costDetail')}
        size="small"
        className="bezel-card"
        extra={
          canEdit && (
            <Button
              size="small"
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => openCostModal('create')}
            >
              {t('proj.addEntry')}
            </Button>
          )
        }
      >
        <Table<CostEntry>
          size="small"
          rowKey="id"
          columns={costColumns}
          dataSource={costs}
          pagination={false}
          locale={{ emptyText: t('proj.emptyCost') }}
          scroll={{ x: 'max-content' }}
        />
      </Card>

      <Card
        title={t('proj.investment.effortEntries')}
        size="small"
        className="bezel-card"
        extra={canEdit && (
          <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => openEffortModal('create')}>
            {t('proj.investment.addEffort')}
          </Button>
        )}
      >
        <Table<ProjectEffortEntry> size="small" rowKey="id" columns={effortColumns} dataSource={effortEntries} pagination={false} scroll={{ x: 'max-content' }} />
      </Card>
    </Space>
  );

  // ----- 风险 -----
  const matrixCellColor = (p: RiskGrade, i: RiskGrade): string => {
    if (p === '高' && i === '高') return '#ff7875';
    if (p === '高' || i === '高') return '#ffd666';
    return '#b7eb8f';
  };

  const riskColumns: ColumnsType<Risk> = [
    {
      title: t('proj.risk.col.title'),
      dataIndex: 'title',
      ellipsis: true,
      render: (v: string, r) => (
        <span style={{ color: r.status === '已关闭' ? 'rgba(0,0,0,0.45)' : undefined }}>
          {v}
        </span>
      ),
    },
    {
      title: t('common.status'),
      dataIndex: 'status',
      width: 90,
      render: (v: Risk['status']) => (
        <Tag color={v === '开放' ? 'processing' : 'default'} style={{ margin: 0 }}>
          {et.riskStatus(v)}
        </Tag>
      ),
    },
    {
      title: t('proj.risk.col.level'),
      key: 'level',
      width: 80,
      render: (_, r) => <RiskLevelTag probability={r.probability} impact={r.impact} />,
    },
    { title: t('proj.risk.col.prob'), dataIndex: 'probability', width: 70, render: (v) => et.riskGrade(v) },
    { title: t('proj.risk.col.impact'), dataIndex: 'impact', width: 70, render: (v) => et.riskGrade(v) },
    { title: t('proj.risk.col.mitigation'), dataIndex: 'mitigation', ellipsis: true, render: (v) => v || '-' },
    ...(canEdit
      ? [
          {
            title: t('common.actions'),
            key: 'action',
            width: 70,
            render: (_: unknown, r: Risk) => (
              <Button type="link" size="small" onClick={() => openRiskModal('edit', r)}>
                {t('common.edit')}
              </Button>
            ),
          } as ColumnsType<Risk>[number],
        ]
      : []),
  ];

  const riskTab = (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card
        title={
          <Space size={8}>
            <span>{t('proj.riskMatrixTitle')}</span>
            <Tag color={riskScope === 'open' ? 'blue' : riskScope === 'closed' ? 'default' : 'purple'} style={{ margin: 0 }}>
              {scopeRisks.length} 项
            </Tag>
          </Space>
        }
        size="small"
        className="bezel-card"
        extra={
          <Segmented<'open' | 'all' | 'closed'>
            size="small"
            value={riskScope}
            onChange={(v) => {
              setRiskScope(v);
              setRiskMatrixFilter(null);
            }}
            options={[
              { label: `${t('proj.riskScopeOpen')} (${openRisks.length})`, value: 'open' },
              { label: `${t('proj.riskScopeAll')} (${risks.length})`, value: 'all' },
              { label: `${t('proj.riskScopeClosed')} (${closedRisks.length})`, value: 'closed' },
            ]}
          />
        }
      >
        <div style={{ display: 'grid', gridTemplateColumns: '90px repeat(3, 90px)', gap: 4, fontSize: 13 }}>
          <div />
          {RISK_GRADES.map((i) => (
            <div key={`h-${i}`} style={{ textAlign: 'center', color: 'rgba(0,0,0,0.45)', fontWeight: 500 }}>
              {t('proj.impactAxis', { g: et.riskGrade(i) })}
            </div>
          ))}
          {RISK_GRADES.map((p) => (
            <div key={`row-${p}`} style={{ display: 'contents' }}>
              <div style={{ lineHeight: '44px', color: 'rgba(0,0,0,0.45)', fontWeight: 500 }}>
                {t('proj.probAxis', { g: et.riskGrade(p) })}
              </div>
              {RISK_GRADES.map((i) => {
                const count = scopeRisks.filter((r) => r.probability === p && r.impact === i).length;
                const isSelected = riskMatrixFilter?.probability === p && riskMatrixFilter?.impact === i;
                return (
                  <div
                    key={`${p}-${i}`}
                    onClick={() => {
                      if (isSelected) {
                        setRiskMatrixFilter(null);
                      } else {
                        setRiskMatrixFilter({ probability: p, impact: i });
                      }
                    }}
                    title={count > 0 ? t('proj.riskCellClickFilter') : undefined}
                    style={{
                      height: 44,
                      lineHeight: '44px',
                      textAlign: 'center',
                      borderRadius: 6,
                      background: matrixCellColor(p, i),
                      color: 'rgba(0,0,0,0.85)',
                      fontWeight: count > 0 ? 700 : 400,
                      opacity: count > 0 ? 1 : 0.4,
                      cursor: count > 0 ? 'pointer' : 'default',
                      border: isSelected ? '2px solid #1677ff' : '2px solid transparent',
                      boxShadow: isSelected ? '0 0 0 2px rgba(22, 119, 255, 0.2)' : undefined,
                      transition: 'all 0.15s ease',
                      position: 'relative',
                      userSelect: 'none',
                    }}
                  >
                    {count}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {riskMatrixFilter && (
          <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
            <span style={{ color: '#1677ff' }}>
              {t('proj.riskFilteredByCell', {
                p: et.riskGrade(riskMatrixFilter.probability),
                i: et.riskGrade(riskMatrixFilter.impact),
              })}
            </span>
            <Button size="small" type="link" style={{ padding: 0, fontSize: 12 }} onClick={() => setRiskMatrixFilter(null)}>
              {t('proj.riskClearFilter')}
            </Button>
          </div>
        )}
      </Card>

      <Card
        title={
          <Space size={8}>
            <span>{t('proj.riskList')}</span>
            <Tag color={riskScope === 'open' ? 'blue' : riskScope === 'closed' ? 'default' : 'purple'} style={{ margin: 0 }}>
              {riskScope === 'open' ? `开放风险 ${filteredRisks.length} 项` : riskScope === 'closed' ? `已关闭 ${filteredRisks.length} 项` : `全部风险 ${filteredRisks.length} 项`}
            </Tag>
          </Space>
        }
        size="small"
        className="bezel-card"
        extra={
          <Space size={12}>
            {riskMatrixFilter && (
              <Tag
                closable
                onClose={() => setRiskMatrixFilter(null)}
                color="blue"
              >
                已按 [{et.riskGrade(riskMatrixFilter.probability)} / {et.riskGrade(riskMatrixFilter.impact)}] 过滤 · {filteredRisks.length} 条
              </Tag>
            )}
            {canEdit && (
              <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => openRiskModal('create')}>
                {t('proj.newRisk')}
              </Button>
            )}
          </Space>
        }
      >
        <Table<Risk>
          size="small"
          rowKey="id"
          columns={riskColumns}
          dataSource={filteredRisks}
          pagination={false}
          locale={{ emptyText: t('proj.emptyRisk') }}
        />
      </Card>
    </Space>
  );

  // ----- 文档 -----
  const attachmentColumns: ColumnsType<AttachmentItem> = [
    {
      title: t('proj.att.col.filename'),
      dataIndex: 'filename',
      ellipsis: true,
      render: (v: string, r) => (
        <Button
          type="link"
          size="small"
          style={{ padding: 0 }}
          icon={<DownloadOutlined />}
          onClick={() => void api.download(`/attachments/${r.id}/download`)}
        >
          {v}
        </Button>
      ),
    },
    { title: t('proj.att.col.size'), dataIndex: 'size', width: 100, render: (v: number) => formatSize(v) },
    {
      title: t('proj.att.col.uploadedAt'),
      dataIndex: 'created_at',
      width: 160,
      onCell: () => ({ className: 'cell-nowrap' }),
      render: (v: string) => (v ? dayjs(v).format('YYYY-MM-DD HH:mm') : '-'),
    },
  ];

  const docsTab = (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Alert
        type="info"
        showIcon
        message={t('proj.charterImport')}
        description={
          <span>
            {t('proj.charterAlert.pre')}
            <Link to="/projects">{t('proj.charterAlert.link')}</Link>
            {t('proj.charterAlert.post')}
          </span>
        }
      />
      <Card
        title={t('proj.attachments')}
        size="small"
        extra={
          !isExample && (
            <Upload
              showUploadList={false}
              customRequest={({ file, onSuccess, onError }) => {
                api
                  .upload<AttachmentItem>(`/attachments?entity_type=project&entity_id=${id}`, file as File)
                  .then((r) => {
                    onSuccess?.(r);
                    message.success(t('proj.attUploaded'));
                    void loadAttachments();
                  })
                  .catch((e) => onError?.(e as Error));
              }}
            >
              <Button size="small" type="primary" icon={<UploadOutlined />}>
                {t('proj.upload')}
              </Button>
            </Upload>
          )
        }
      >
        <Table<AttachmentItem>
          size="small"
          rowKey="id"
          columns={attachmentColumns}
          dataSource={attachments}
          pagination={false}
          locale={{ emptyText: t('proj.emptyAtt') }}
        />
      </Card>
    </Space>
  );

  const renderSidecar = () => (
    <aside className="cockpit-shell__sidecar" style={{ width: 330, minWidth: 330, maxWidth: 350 }} aria-label="项目关键卡点与交付物">
      {/* 关键里程碑卡点 (Gate) */}
      <Card
        size="small"
        className="bezel-card"
        title={
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>关键里程碑卡点 (Gate)</span>
            {milestoneTracking.length > 0 && <Tag color="blue" style={{ margin: 0 }}>{milestoneTracking.length}</Tag>}
          </div>
        }
      >
        {milestoneTracking.length === 0 ? (
          <div style={{ padding: '16px 8px', textAlign: 'center', color: '#94a3b8', fontSize: 12 }}>
            暂无里程碑节点，可在 WBS 树表中标记里程碑。
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {milestoneTracking.slice(0, 4).map((m) => (
              <div
                key={m.id}
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: '1px solid #e2e8f0',
                  background: m.status === '已完成' ? '#f6ffed' : m.status === '已延期' ? '#fff1f0' : '#f8fafc',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontWeight: 600, fontSize: 12, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {m.wbs_code} {m.name}
                  </span>
                  <Tag
                    color={m.status === '已完成' ? 'success' : m.status === '已延期' ? 'error' : 'processing'}
                    style={{ margin: 0, fontSize: 10, lineHeight: '18px', padding: '0 4px' }}
                  >
                    {m.status}
                  </Tag>
                </div>
                <div style={{ fontSize: 11, color: '#64748b', display: 'flex', justifyContent: 'space-between' }}>
                  <span>目标: {m.end_date}</span>
                  {m.assignee_name && <span>{m.assignee_name}</span>}
                </div>
              </div>
            ))}
            <Button
              type="link"
              size="small"
              style={{ padding: 0, fontSize: 12, textAlign: 'right' }}
              onClick={() => setActiveTab('progress')}
            >
              在 WBS 查看全部里程碑 →
            </Button>
          </div>
        )}
      </Card>

      {/* 归档交付物 (Artifacts) */}
      <Card
        size="small"
        className="bezel-card"
        title={
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>归档交付物 (Artifacts)</span>
            <Button
              type="link"
              size="small"
              style={{ padding: 0, fontSize: 12 }}
              onClick={() => setActiveTab('docs')}
            >
              全部 ({attachments.length})
            </Button>
          </div>
        }
      >
        {attachments.length === 0 ? (
          <div style={{ padding: '16px 8px', textAlign: 'center', color: '#94a3b8', fontSize: 12 }}>
            暂无上传交付文档。
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {attachments.slice(0, 4).map((att) => (
              <div
                key={att.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '6px 8px',
                  borderRadius: 6,
                  background: '#f8fafc',
                  border: '1px solid #f1f5f9',
                  fontSize: 12,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1, marginRight: 8 }}>
                  <PaperClipOutlined style={{ color: '#64748b', flexShrink: 0 }} />
                  <Button
                    type="link"
                    size="small"
                    style={{ padding: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left', maxWidth: 180 }}
                    onClick={() => void api.download(`/attachments/${att.id}/download`)}
                  >
                    {att.filename}
                  </Button>
                </div>
                <span style={{ color: '#94a3b8', fontSize: 11, whiteSpace: 'nowrap' }}>{formatSize(att.size)}</span>
              </div>
            ))}
          </div>
        )}
        <Button
          block
          size="small"
          type="dashed"
          style={{ marginTop: 8 }}
          onClick={() => setActiveTab('docs')}
        >
          + 管理交付文档
        </Button>
      </Card>

      {/* 项目健康与风险罗盘 */}
      <Card
        size="small"
        className="bezel-card"
        title={
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>健康与风险罗盘</span>
            <HealthDot health={detail.health} />
          </div>
        }
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8, marginBottom: 10 }}>
          <div style={{ background: '#f8fafc', padding: '8px 10px', borderRadius: 8, border: '1px solid #e2e8f0' }}>
            <div style={{ fontSize: 11, color: '#64748b' }}>开放风险</div>
            <div style={{ fontSize: 16, fontWeight: 700, color: openRisks.length > 0 ? '#fa8c16' : '#52c41a' }}>
              {openRisks.length} 项
            </div>
          </div>
          <div style={{ background: '#f8fafc', padding: '8px 10px', borderRadius: 8, border: '1px solid #e2e8f0' }}>
            <div style={{ fontSize: 11, color: '#64748b' }}>高危风险</div>
            <div style={{ fontSize: 16, fontWeight: 700, color: urgentRiskCount > 0 ? '#ff4d4f' : '#64748b' }}>
              {urgentRiskCount} 项
            </div>
          </div>
        </div>
        <Button
          block
          size="small"
          onClick={() => setActiveTab('risk')}
        >
          查看风险矩阵与清单 →
        </Button>
      </Card>
    </aside>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {isExample && <ExampleAlert />}
      <DocumentTypeHint documentType="project" />

      {/* 头部：企业级驾驶舱顶栏 */}
      <div className="bezel-card" style={{ padding: '16px 20px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
          <div>
            <Space size={8} wrap style={{ marginBottom: 6 }}>
              <Button icon={<ArrowLeftOutlined />} size="small" onClick={() => goBack('/projects/list')}>
                {t('proj.back')}
              </Button>
              <AdjacentRecordNavigator
                scope="projects"
                currentId={id}
                onNavigatePath={(nextId) => `/projects/${nextId}`}
              />
              <Tag color="blue" style={{ fontFamily: 'monospace', fontWeight: 600, fontSize: 12, padding: '2px 8px' }}>
                {detail.project_code}
              </Tag>
              <Typography.Title level={4} style={{ margin: 0, display: 'inline-block' }}>
                {detail.name}
              </Typography.Title>
              <StatusBadge status={detail.status} name={detail.status_name} />
              <HealthDot health={detail.health} />
            </Space>
            <div style={{ fontSize: 12, color: '#64748b', display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 4 }}>
              <span>项目经理: <strong style={{ color: '#0f172a' }}>{detail.pm_name || '-'}</strong></span>
              <span>所属业务集: <strong style={{ color: '#0f172a' }}>{detail.portfolio_name || '-'}</strong></span>
              <span>计划周期: <strong style={{ color: '#0f172a' }}>{detail.planned_start} ~ {detail.planned_end}</strong></span>
              <span>预算: <strong style={{ color: '#0f172a' }}>{fmt10k(detail.budget_10k)}</strong></span>
              {detail.actual_cost_10k != null && (
                <span>实际花费: <strong style={{ color: '#0f172a' }}>{fmt10k(detail.actual_cost_10k)}</strong></span>
              )}
            </div>
          </div>

          <Space wrap size={8}>
            {canEdit && !isFinal && (
              <Button icon={<EditOutlined />} onClick={() => setEditOpen(true)}>
                {t('common.edit')}
              </Button>
            )}
            {canEdit && (detail.allowed_transitions ?? []).map((tr) => (
              <Button
                key={tr.to}
                type={tr.to === 'cancelled' ? 'default' : 'primary'}
                danger={tr.to === 'cancelled'}
                onClick={() => runTransition(tr)}
              >
                {tr.to_name}
              </Button>
            ))}
          </Space>
        </div>
      </div>

      <ReasonModal
        open={!!reasonTr}
        opLabel={reasonTr?.to_name ?? ''}
        projectName={detail.name}
        onClose={() => setReasonTr(null)}
        onSubmit={async (reason) => {
          if (!reasonTr) return;
          await api.post(`/projects/${id}/transition`, { to: reasonTr.to, fields: { reason } });
          message.success(t('proj.actionOk'));
          setReasonTr(null);
          void loadDetail();
        }}
      />

      {/* 非对称双栏驾驶舱：主视窗 + 右侧卡点侧轨 */}
      <div className="cockpit-shell">
        <div className="cockpit-shell__main">
          <Card className="bezel-card">
            <Tabs
              activeKey={activeTab}
              onChange={setActiveTab}
              items={[
                { key: 'overview', label: t('proj.tab.overview'), children: overviewTab },
                { key: 'progress', label: t('proj.tab.progress'), children: progressTab },
                { key: 'cost', label: t('proj.tab.cost'), children: costTab },
                { key: 'risk', label: t('proj.tab.risk'), children: riskTab },
                { key: 'docs', label: t('proj.tab.docs'), children: docsTab },
              ]}
            />
          </Card>
        </div>
        {renderSidecar()}
      </div>

      {/* 编辑基本信息（共享编辑弹窗，含实际起止） */}
      <ProjectEditModal
        project={
          editOpen
            ? {
                id: detail.id,
                name: detail.name,
                pm: detail.pm,
                planned_start: detail.planned_start,
                planned_end: detail.planned_end,
                portfolio_id: detail.portfolio_id,
                service_item_id: detail.service_item_id,
                budget_10k: detail.budget_10k,
                description: detail.description,
                actual_start: detail.actual_start,
                actual_end: detail.actual_end,
                background: detail.background,
                goals: detail.goals,
                scope_in: detail.scope_in,
                scope_out: detail.scope_out,
                resource_note: detail.resource_note,
                org_members: detail.org_members ?? [],
                stakeholders: detail.stakeholders ?? [],
                workflow_edit_mode: detail.workflow_edit_mode,
              }
            : null
        }
        onClose={() => setEditOpen(false)}
        onSaved={() => {
          setEditOpen(false);
          void loadDetail();
        }}
      />

      {/* 重启项目 Modal（closed/completed → active，可选流程回退节点） */}
      <Modal
        title={t('proj.restartTitle')}
        open={!!restartTr}
        onOk={() => void submitRestart()}
        confirmLoading={restartSaving}
        onCancel={() => setRestartTr(null)}
        destroyOnClose
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Typography.Text type="secondary">{t('proj.restartHint')}</Typography.Text>
          {(detail.process?.steps?.length ?? 0) > 0 && (
            <div>
              <div style={{ marginBottom: 4 }}>{t('proj.restartRewindLabel')}</div>
              <Select
                allowClear
                style={{ width: '100%' }}
                placeholder={t('proj.restartRewindPlaceholder')}
                value={restartSeq}
                onChange={(v?: number) => setRestartSeq(v)}
                options={(detail.process?.steps ?? []).map((s) => ({
                  value: s.seq,
                  label: `${s.seq}. ${s.name}`,
                }))}
              />
            </div>
          )}
        </Space>
      </Modal>

      {/* WBS 层级与顺序调整：树形变更必须显式确认，拖拽仅用于同级排序。 */}
      <Modal
        title={t('proj.wbs.moveTitle', { name: moveTask?.name ?? '' })}
        open={!!moveTask}
        onOk={() => moveTask && void moveWbsTask(moveTask, moveParentId, moveBeforeId)}
        confirmLoading={moveSaving}
        onCancel={() => setMoveTask(null)}
        destroyOnClose
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert type="info" showIcon message={t('proj.wbs.moveHint')} />
          <div>
            <div style={{ marginBottom: 4 }}>{t('proj.wbs.newParent')}</div>
            <Select
              allowClear
              value={moveParentId ?? undefined}
              placeholder={t('proj.wbs.root')}
              options={movableParentOptions}
              style={{ width: '100%' }}
              onChange={(value?: string) => {
                setMoveParentId(value ?? null);
                setMoveBeforeId(null);
              }}
            />
          </div>
          <div>
            <div style={{ marginBottom: 4 }}>{t('proj.wbs.movePosition')}</div>
            <Select
              allowClear
              value={moveBeforeId ?? undefined}
              placeholder={t('proj.wbs.moveToEnd')}
              options={moveSiblingOptions}
              style={{ width: '100%' }}
              onChange={(value?: string) => setMoveBeforeId(value ?? null)}
            />
          </div>
        </Space>
      </Modal>

      {/* 动态编辑 Modal */}
      <Modal
        title={t('proj.editLatestTooltip')}
        open={updateModalOpen}
        onOk={() => void handleSaveUpdate()}
        onCancel={() => setUpdateModalOpen(false)}
        confirmLoading={updateSaving}
        destroyOnClose
      >
        <div style={{ marginBottom: 8, color: '#64748b', fontSize: 12 }}>
          支持录入多条项目动态，每条动态独占一行（建议包含日期与关键进展说明）：
        </div>
        <Input.TextArea
          rows={6}
          value={updateText}
          onChange={(e) => setUpdateText(e.target.value)}
          placeholder="例如：&#10;2026.12.12：第一批接口联调完成&#10;2026.12.15：开始全链路UAT验收"
          maxLength={1000}
          showCount
        />
      </Modal>

      {/* 新建/编辑任务 Modal */}
      <Modal
        title={
          taskModal?.mode === 'edit'
            ? t('proj.editTaskTitle', { name: taskModal.task?.name ?? '' })
            : taskModal?.parent
              ? t('proj.newSubtaskTitle', { name: taskModal.parent.name })
              : t('proj.newTask')
        }
        open={!!taskModal}
        width={600}
        onOk={() => void submitTask()}
        confirmLoading={taskSaving}
        onCancel={() => setTaskModal(null)}
        destroyOnClose
      >
        <Form form={taskForm} layout="vertical" preserve={false} initialValues={{ is_milestone: false }}>
          <Form.Item name="name" label={t('proj.taskName')} rules={[{ required: true, message: t('proj.taskNameRequired') }]}>
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item name="stage" label={t('proj.stage')}>
            <Input maxLength={100} />
          </Form.Item>
          <Form.Item name="assignee" label={t('proj.assignee')} rules={[{ required: true, message: t('proj.assigneeRequired') }]}>
            <Select showSearch optionFilterProp="label" options={memberOptions} />
          </Form.Item>
          <Form.Item name="dates" label={t('proj.dateRange')} rules={[{ required: true, message: t('proj.dateRangeRequired') }]}>
            <DatePicker.RangePicker style={{ width: '100%' }} />
          </Form.Item>
          {taskModal?.mode === 'edit' && (
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item name="actual_start" label={t('proj.actualStart')}>
                  <DatePicker
                    style={{ width: '100%' }}
                    disabled={Boolean(taskModal.task?.completed_locked)}
                  />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item
                  name="actual_end"
                  label={t('proj.actualEnd')}
                  dependencies={['actual_start']}
                  extra={taskModal.task?.completed_locked ? t('proj.wbs.actualDatesLocked') : undefined}
                  rules={[
                    {
                      validator: async (_, value: Dayjs | null) => {
                        if (!value) return;
                        if (value.isAfter(dayjs(), 'day')) {
                          throw new Error(t('proj.wbs.actualEndFuture'));
                        }
                        const actualStart = taskForm.getFieldValue('actual_start') as Dayjs | null;
                        if (actualStart && value.isBefore(actualStart, 'day')) {
                          throw new Error(t('proj.actualEndBeforeStart'));
                        }
                      },
                    },
                  ]}
                >
                  <DatePicker
                    style={{ width: '100%' }}
                    disabled={Boolean(taskModal.task?.completed_locked)}
                    disabledDate={(current) => current.isAfter(dayjs(), 'day')}
                  />
                </Form.Item>
              </Col>
            </Row>
          )}
          <Form.Item name="wbs_dict" label={t('proj.wbsDict')}>
            <Input.TextArea rows={2} maxLength={1000} placeholder={t('proj.wbsDictPlaceholder')} />
          </Form.Item>
          <Form.Item name="deliverable" label={t('proj.deliverable')}>
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item name="is_milestone" label={t('proj.isMilestone')} valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item
            name="predecessor_ids"
            label={t('proj.predecessor')}
            extra={t('proj.predecessorExtra')}
          >
            <Select
              mode="multiple"
              allowClear
              optionFilterProp="label"
              options={wbs
                .filter((t) => t.id !== taskModal?.task?.id)
                .map((t) => ({ value: t.id, label: `${t.wbs_code} ${t.name}` }))}
            />
          </Form.Item>
          <Form.Item name="remarks" label={t('proj.remarks')}>
            <Input.TextArea rows={2} maxLength={1000} />
          </Form.Item>
          <Form.Item name="description" label={t('proj.taskDesc')}>
            <Input.TextArea rows={2} maxLength={1000} />
          </Form.Item>
        </Form>
      </Modal>

      {/* 新增/编辑成本明细 Modal */}
      <Modal
        title={costModal?.mode === 'edit' ? t('proj.editCostTitle') : t('proj.addCostTitle')}
        open={!!costModal}
        onOk={() => void submitCost()}
        confirmLoading={costSaving}
        onCancel={() => setCostModal(null)}
        destroyOnClose
      >
        <Form form={costForm} layout="vertical" preserve={false}>
          <Form.Item name="entry_date" label={t('proj.cost.col.date')} rules={[{ required: true, message: t('proj.cost.dateRequired') }]}>
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            name="amount_cny"
            label={t('proj.investment.amountCny')}
            rules={[{ required: true, message: t('proj.cost.amountRequired') }]}
          >
            <InputNumber min={0.01} precision={2} style={{ width: '100%' }} placeholder={t('proj.cost.amountPlaceholder')} />
          </Form.Item>
          <Form.Item name="category" label={t('proj.investment.category')} initialValue="other" rules={[{ required: true }]}>
            <Select options={['software', 'hardware', 'cloud', 'network', 'security', 'service', 'outsourcing', 'telecom', 'facility', 'labor', 'other', 'legacy'].map((value) => ({ value, label: t(`proj.investment.category.${value}`) }))} />
          </Form.Item>
          <Form.Item name="cost_type" label={t('proj.investment.costType')} initialValue="incurred" rules={[{ required: true }]}>
            <Select options={['incurred', 'committed', 'paid'].map((value) => ({ value, label: t(`proj.investment.costType.${value}`) }))} />
          </Form.Item>
          <Form.Item name="supplier" label={t('proj.investment.supplier')}>
            <Input maxLength={128} />
          </Form.Item>
          <Form.Item name="note" label={t('proj.cost.col.note')}>
            <Input maxLength={200} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={budgetModal?.mode === 'edit' ? t('proj.investment.editBudget') : t('proj.investment.addBudget')}
        open={!!budgetModal}
        onOk={() => void submitBudgetItem()}
        confirmLoading={investmentSaving}
        onCancel={() => setBudgetModal(null)}
        destroyOnClose
      >
        <Form form={budgetForm} layout="vertical" preserve={false}>
          <Form.Item name="category" label={t('proj.investment.category')} initialValue="software" rules={[{ required: true }]}>
            <Select options={['software', 'hardware', 'cloud', 'network', 'security', 'service', 'outsourcing', 'telecom', 'facility', 'labor', 'other', 'legacy'].map((value) => ({ value, label: t(`proj.investment.category.${value}`) }))} />
          </Form.Item>
          <Form.Item name="name" label={t('proj.investment.name')} rules={[{ required: true }]}><Input maxLength={128} /></Form.Item>
          <Form.Item name="amount_cny" label={t('proj.investment.amountCny')} rules={[{ required: true }]}><InputNumber min={0.01} precision={2} style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="note" label={t('proj.cost.col.note')}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
        </Form>
      </Modal>

      <Modal
        title={effortModal?.mode === 'edit' ? t('proj.investment.editEffort') : t('proj.investment.addEffort')}
        open={!!effortModal}
        onOk={() => void submitEffortEntry()}
        confirmLoading={investmentSaving}
        onCancel={() => setEffortModal(null)}
        destroyOnClose
      >
        <Form form={effortForm} layout="vertical" preserve={false}>
          <Form.Item name="person_id" label={t('proj.investment.person')} rules={[{ required: true }]}>
            <Select showSearch optionFilterProp="label" options={members.map((row) => ({ value: row.id, label: row.name }))} />
          </Form.Item>
          <Form.Item name="work_date" label={t('proj.investment.workDate')} rules={[{ required: true }]}><DatePicker style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="role_type" label={t('proj.investment.roleType')} initialValue="implementation" rules={[{ required: true }]}>
            <Select options={['design', 'development', 'testing', 'implementation', 'pm', 'operations', 'other'].map((value) => ({ value, label: t(`proj.investment.role.${value}`) }))} />
          </Form.Item>
          <Form.Item name="effort_days" label={t('proj.investment.effort')} rules={[{ required: true }]}><InputNumber min={0.01} max={31} precision={2} style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="standard_rate_cny_per_day" label={t('proj.investment.rate')}><InputNumber min={0} precision={2} style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="note" label={t('proj.cost.col.note')}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
        </Form>
      </Modal>

      {/* 新建/编辑风险 Modal */}
      <Modal
        title={riskModal?.mode === 'edit' ? t('proj.editRisk') : t('proj.newRisk')}
        open={!!riskModal}
        onOk={() => void submitRisk()}
        confirmLoading={riskSaving}
        onCancel={() => setRiskModal(null)}
        destroyOnClose
      >
        <Form
          form={riskForm}
          layout="vertical"
          preserve={false}
          initialValues={{ probability: '中', impact: '中', status: '开放' }}
        >
          <Form.Item name="title" label={t('proj.riskTitle')} rules={[{ required: true, message: t('proj.riskTitleRequired') }]}>
            <Input maxLength={200} />
          </Form.Item>
          <Space size={16}>
            <Form.Item name="probability" label={t('proj.riskProb')} rules={[{ required: true }]} style={{ width: 120 }}>
              <Select options={RISK_GRADES.map((g) => ({ value: g, label: et.riskGrade(g) }))} />
            </Form.Item>
            <Form.Item name="impact" label={t('proj.riskImpact')} rules={[{ required: true }]} style={{ width: 120 }}>
              <Select options={RISK_GRADES.map((g) => ({ value: g, label: et.riskGrade(g) }))} />
            </Form.Item>
            {riskModal?.mode === 'edit' && (
              <Form.Item name="status" label={t('common.status')} style={{ width: 120 }}>
                <Select options={['开放', '已关闭'].map((s) => ({ value: s, label: et.riskStatus(s) }))} />
              </Form.Item>
            )}
          </Space>
          <Form.Item name="mitigation" label={t('proj.mitigation')}>
            <Input.TextArea rows={3} maxLength={1000} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
