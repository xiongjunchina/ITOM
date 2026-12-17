import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Badge,
  Button,
  Card,
  Collapse,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Progress,
  Select,
  Space,
  Tag,
  Tooltip,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import Table from '../../components/SortableTable';
import {
  AccountBookOutlined,
  AlertOutlined,
  CheckCircleOutlined,
  ClearOutlined,
  DownloadOutlined,
  FolderOutlined,
  ImportOutlined,
  PlusOutlined,
  ProjectOutlined,
  ReloadOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { Dayjs } from 'dayjs';
import { api } from '../../api/client';
import { useT } from '../../i18n';
import { ExampleTag } from '../../components/ExampleTag';
import PendingStepCell from '../../components/PendingStepCell';
import type { PendingStep } from '../../components/PendingStepCell';
import { useAuthStore, hasPermission } from '../../stores/auth';
import type {
  Member,
  Portfolio,
  ProjectDetail,
  ProjectRow,
  ProjectStatus,
  RequirementRow,
  ServiceItem,
} from '../../api/types';
import { PROJECT_STATUS } from '../../api/types';
import { useEnums } from '../../i18n/enums';
import { HealthDot, StatusBadge, fetchLinkableRequirements } from './shared';
import CharterImportModal from './CharterImportModal';
import { saveListNavigationContext } from '../../components/AdjacentRecordNavigator';
import ReasonModal from './ReasonModal';
import ProjectEditModal, { type ProjectEditModalProject } from './ProjectEditModal';
import DocumentTypeHint from '../../components/DocumentTypeHint';

const STATUS_KEYS = Object.keys(PROJECT_STATUS) as ProjectStatus[];

/** 写权限：优先权限矩阵；存量会话缺失 permissions 时放行（后端仍会校验并中文提示） */
function useProjectPerm(action: 'create' | 'edit' | 'delete'): boolean {
  const user = useAuthStore((s) => s.user);
  return user?.permissions ? hasPermission(user, 'projects', action) : true;
}

// ---------------- 项目列表 ----------------

interface ProjectFormValues {
  name: string;
  pm: string;
  planned: [Dayjs, Dayjs];
  /** M16：关联来源需求（转项目管理且未挂接项目），项目验收关闭自动闭环该需求 */
  requirement_id?: string;
  portfolio_id?: string;
  service_item_id?: string;
  budget_10k?: number;
  description?: string;
}

function ProjectList() {
  const t = useT();
  const et = useEnums();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const createRequested = searchParams.get('create') === '1';
  const canCreate = useProjectPerm('create');
  const canEdit = useProjectPerm('edit');
  const canDelete = useProjectPerm('delete');
  // M28：关闭项目仅 admin 或该项目 PM 本人
  const user = useAuthStore((s) => s.user);
  const isAdmin = !!user?.permissions?.['*'];

  const [items, setItems] = useState<ProjectRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);

  // 筛选
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [portfolioId, setPortfolioId] = useState<string | undefined>();
  const [mineOnly, setMineOnly] = useState(false);
  const [healthFilter, setHealthFilter] = useState<'all' | 'green' | 'risk'>('all');
  const [portfolios, setPortfolios] = useState<Portfolio[]>([]);

  const resetAllFilters = useCallback(() => {
    setQ('');
    setStatus(undefined);
    setPortfolioId(undefined);
    setMineOnly(false);
    setHealthFilter('all');
    setPage(1);
  }, []);

  const hasActiveFilters = Boolean(q || status || portfolioId || mineOnly || healthFilter !== 'all');

  // 新建项目 / 章程导入
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<ProjectFormValues>();
  const [members, setMembers] = useState<Member[]>([]);
  const [serviceItems, setServiceItems] = useState<ServiceItem[]>([]);
  const [linkableReqs, setLinkableReqs] = useState<RequirementRow[]>([]);
  const [charterOpen, setCharterOpen] = useState(false);
  const directCreateStarted = useRef(false);

  // 行内编辑（共享编辑弹窗）：列表行缺 service_item_id/description，先取详情再打开
  const [editing, setEditing] = useState<ProjectEditModalProject | null>(null);

  const openRowEdit = async (r: ProjectRow) => {
    try {
      const d = await api.get<ProjectDetail>(`/projects/${r.id}`);
      setEditing({
        id: d.id,
        name: d.name,
        pm: d.pm,
        planned_start: d.planned_start,
        planned_end: d.planned_end,
        portfolio_id: d.portfolio_id,
        service_item_id: d.service_item_id,
        budget_10k: d.budget_10k,
        description: d.description,
        actual_start: d.actual_start,
        actual_end: d.actual_end,
        background: d.background,
        goals: d.goals,
        scope_in: d.scope_in,
        scope_out: d.scope_out,
        resource_note: d.resource_note,
        org_members: d.org_members ?? [],
        stakeholders: d.stakeholders ?? [],
        workflow_edit_mode: d.workflow_edit_mode,
      });
    } catch {
      // 已统一提示
    }
  };

  // 列表快捷操作（M14；M14.1 暂停/关闭必填理由，删除不限状态）
  const [reasonOp, setReasonOp] = useState<{ project: ProjectRow; to: string; label: string } | null>(null);

  const runTransition = (r: ProjectRow, to: string, label: string) => {
    if (to === 'paused' || to === 'closed') {
      setReasonOp({ project: r, to, label });
      return;
    }
    Modal.confirm({
      title: t('proj.op.confirmTitle', { op: label, name: r.name }),
      content: to === 'active' ? t('proj.op.restartHint') : undefined,
      okText: t('common.confirm'),
      cancelText: t('common.cancel'),
      onOk: async () => {
        await api.post(`/projects/${r.id}/transition`, { to, fields: {} });
        message.success(t('proj.actionOk'));
        void load();
      },
    });
  };
  const runDelete = (r: ProjectRow) => {
    Modal.confirm({
      title: t('proj.op.deleteTitle', { name: r.name }),
      content: t('proj.op.deleteCascade'),
      okText: t('common.delete'),
      okButtonProps: { danger: true },
      cancelText: t('common.cancel'),
      onOk: async () => {
        await api.delete(`/projects/${r.id}`);
        message.success(t('proj.op.deleted'));
        void load();
      },
    });
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getList<ProjectRow>('/projects', {
        page,
        page_size: pageSize,
        q: q || undefined,
        status: status || undefined,
        portfolio_id: portfolioId || undefined,
        scope: mineOnly ? 'mine' : undefined,
      });
      setItems(res.items);
      saveListNavigationContext('projects', {
        listPath: '/projects/list',
        endpoint: '/projects',
        params: {
          q: q || undefined,
          status: status || undefined,
          portfolio_id: portfolioId || undefined,
          scope: mineOnly ? 'mine' : undefined,
        },
        page,
        pageSize,
        total: res.total,
        items: res.items.map((item) => item.id),
      });
      setTotal(res.total);
    } catch {
      // 已统一提示
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, q, status, portfolioId, mineOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  // 从组合 tab 的「项目数」链接跳入：?portfolio=xxx 预置组合筛选
  const portfolioParam = searchParams.get('portfolio');
  useEffect(() => {
    if (portfolioParam) {
      setPortfolioId(portfolioParam);
      setPage(1);
    }
  }, [portfolioParam]);

  useEffect(() => {
    api
      .getList<Portfolio>('/portfolios')
      .then((res) => setPortfolios(res.items))
      .catch(() => undefined);
  }, []);

  const openCreate = () => {
    form.resetFields();
    setCreateOpen(true);
    if (members.length === 0) {
      api
        .getList<Member>('/members', { page: 1, page_size: 2000, scope: 'it' })
        .then((res) => setMembers(res.items))
        .catch(() => undefined);
    }
    if (serviceItems.length === 0) {
      api
        .getList<ServiceItem>('/service-items')
        .then((res) => setServiceItems(res.items.filter((i) => i.status === '上架')))
        .catch(() => undefined);
    }
    // 关联需求候选每次打开都刷新（挂接状态随建项目实时变化）
    fetchLinkableRequirements()
      .then(setLinkableReqs)
      .catch(() => undefined);
  };

  useEffect(() => {
    if (!createRequested || !canCreate || directCreateStarted.current) return;
    directCreateStarted.current = true;
    openCreate();
    // openCreate intentionally captures the current form and option loaders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createRequested, canCreate]);

  const submitCreate = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const created = await api.post<ProjectRow>('/projects', {
        name: values.name,
        pm: values.pm,
        planned_start: values.planned[0].format('YYYY-MM-DD'),
        planned_end: values.planned[1].format('YYYY-MM-DD'),
        requirement_id: values.requirement_id ?? null,
        portfolio_id: values.portfolio_id ?? null,
        service_item_id: values.service_item_id ?? null,
        budget_10k: values.budget_10k ?? null,
        description: values.description || null,
      });
      message.success(t('proj.projectCreated', { code: created.project_code ?? '' }));
      setCreateOpen(false);
      if (created?.id) {
        navigate(`/projects/${created.id}`);
      } else {
        void load();
      }
    } catch {
      // 已统一提示
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnsType<ProjectRow> = [
    {
      title: t('proj.col.code'),
      dataIndex: 'project_code',
      width: 150,
      fixed: 'left',
      onCell: () => ({ className: 'cell-nowrap' }),
      render: (v: string, r) => (
        <Space size={6}>
          <Link
            to={`/projects/${r.id}`}
            style={{
              fontFamily: 'var(--font-mono, monospace)',
              fontWeight: 600,
              color: '#2563eb',
            }}
          >
            {v}
          </Link>
          {r.is_example && <ExampleTag />}
        </Space>
      ),
    },
    {
      title: t('proj.col.name'),
      dataIndex: 'name',
      width: 240,
      ellipsis: true,
      render: (v: string, r) => (
        <div style={{ display: 'inline-flex', flexDirection: 'column', gap: 2, verticalAlign: 'middle', maxWidth: '100%' }}>
          <span style={{ fontWeight: 600, color: '#0f172a' }}>{v}</span>
          {r.portfolio_name && (
            <span style={{ fontSize: 11, color: '#64748b' }}>
              <FolderOutlined style={{ marginRight: 4, color: '#94a3b8' }} />
              {r.portfolio_name}
            </span>
          )}
        </div>
      ),
    },
    {
      title: t('proj.col.portfolio'),
      dataIndex: 'portfolio_name',
      width: 140,
      ellipsis: true,
      render: (v: string | null) => (v ? <Tag color="blue" style={{ borderRadius: 4, margin: 0 }}>{v}</Tag> : '-'),
    },
    {
      title: t('proj.col.pm'),
      dataIndex: 'pm_name',
      width: 110,
      render: (v: string | null) => (v ? <span style={{ fontWeight: 500, color: '#334155' }}>{v}</span> : '-'),
    },
    {
      title: t('common.status'),
      dataIndex: 'status',
      width: 110,
      render: (_, r) => <StatusBadge status={r.status} name={r.status_name} />,
    },
    {
      title: t('proj.col.health'),
      dataIndex: 'health',
      width: 100,
      render: (v: ProjectRow['health']) => {
        const isRed = v === 'red';
        const isYellow = v === 'yellow';
        return (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: '2px 8px',
              borderRadius: 12,
              background: isRed ? '#fef2f2' : isYellow ? '#fffbeb' : '#f0fdf4',
              border: `1px solid ${isRed ? '#fecaca' : isYellow ? '#fde68a' : '#bbf7d0'}`,
            }}
          >
            <HealthDot health={v} />
          </span>
        );
      },
    },
    {
      title: t('proj.col.progress'),
      dataIndex: 'progress',
      width: 140,
      render: (v: number | null) =>
        v == null ? (
          '-'
        ) : (
          <div style={{ width: 110 }}>
            <Progress
              percent={v}
              size="small"
              strokeColor={
                v >= 100
                  ? '#10b981'
                  : v >= 50
                  ? { from: '#3b82f6', to: '#10b981' }
                  : '#2563eb'
              }
              format={(p) => <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{p ?? 0}%</span>}
            />
          </div>
        ),
    },
    {
      title: t('proj.col.planned'),
      key: 'planned',
      width: 200,
      onCell: () => ({ className: 'cell-nowrap' }),
      render: (_, r) => (
        <span style={{ fontFamily: 'monospace', color: '#475569', fontSize: 12 }}>
          {r.planned_start} ~ {r.planned_end}
        </span>
      ),
    },
    {
      title: t('proj.col.budgetUsage'),
      dataIndex: 'budget_usage',
      width: 100,
      render: (v: number | null) => {
        if (v == null) return '-';
        const isOver = v > 100;
        const isWarn = v >= 85 && v <= 100;
        return (
          <span
            style={{
              fontFamily: 'monospace',
              fontWeight: isOver || isWarn ? 700 : 500,
              color: isOver ? '#ef4444' : isWarn ? '#f59e0b' : '#334155',
            }}
          >
            {v}%
          </span>
        );
      },
    },
    {
      title: t('proj.col.milestones'),
      key: 'milestones',
      width: 100,
      render: (_, r) => {
        const hasOverdue = (r.milestone_overdue ?? 0) > 0;
        return (
          <Space size={4}>
            {hasOverdue ? (
              <Tooltip title={t('proj.milestoneOverdueTitle', { n: r.milestone_overdue })}>
                <Tag color="error" style={{ margin: 0, borderRadius: 10, fontWeight: 600 }}>
                  逾期 {r.milestone_overdue}
                </Tag>
              </Tooltip>
            ) : (
              <Tag color="default" style={{ margin: 0, borderRadius: 10 }}>
                {r.milestone_total ?? 0} 项
              </Tag>
            )}
          </Space>
        );
      },
    },
    {
      title: t('comp.pending.col'),
      key: 'pending',
      width: 190,
      render: (_: unknown, r: ProjectRow) => (
        <PendingStepCell pending={(r as ProjectRow & { pending_step?: PendingStep | null }).pending_step} onGo={() => navigate(`/projects/${r.id}`)} />
      ),
    },
    ...(canEdit || canDelete || items.some((item) => item.can_edit || item.can_delete)
      ? [
          {
            title: t('common.actions'),
            key: 'action',
            width: 236,
            fixed: 'right' as const,
            render: (_: unknown, r: ProjectRow) => {
              if (r.is_example && !isAdmin) return null;
              const st = r.status;
              const isFinal = st === 'closed' || st === 'cancelled';
              const linkBtn = (
                label: string,
                enabled: boolean,
                onClick: () => void,
                tip: string,
                danger = false,
              ) => {
                const b = (
                  <Button
                    type="link"
                    size="small"
                    danger={danger}
                    disabled={!enabled}
                    style={{ paddingInline: 4 }}
                    onClick={onClick}
                  >
                    {label}
                  </Button>
                );
                return enabled ? b : <Tooltip title={tip}>{b}</Tooltip>;
              };
              return (
                <span style={{ whiteSpace: 'nowrap' }}>
                  {!r.is_example && (r.can_edit ?? canEdit) && linkBtn(t('common.edit'), !isFinal, () => void openRowEdit(r), t('proj.editFinalTooltip'))}
                  {!r.is_example && canEdit && linkBtn(t('proj.op.pause'), st === 'active', () => runTransition(r, 'paused', t('proj.op.pause')), t('proj.op.onlyActive'))}
                  {!r.is_example && canEdit && (isAdmin || r.pm === user?.person_id) &&
                    linkBtn(t('proj.op.close'), ['active', 'paused', 'completed'].includes(st), () => runTransition(r, 'closed', t('proj.op.close')), t('proj.op.closeDisabled'))}
                  {!r.is_example && canEdit && linkBtn(t('proj.op.restart'), ['paused', 'closed', 'completed'].includes(st), () => runTransition(r, 'active', t('proj.op.restart')), t('proj.op.restartDisabled'))}
                  {(r.can_delete ?? canDelete) && linkBtn(t('common.delete'), true, () => runDelete(r), '', true)}
                </span>
              );
            },
          } as ColumnsType<ProjectRow>[number],
        ]
      : []),
  ];

  const activeCount = useMemo(() => items.filter((r) => r.status === 'active').length, [items]);
  const greenHealthCount = useMemo(() => items.filter((r) => r.health === 'green').length, [items]);
  const riskOrOverdueCount = useMemo(() => items.filter((r) => r.health === 'red' || r.health === 'yellow' || (r.milestone_overdue ?? 0) > 0).length, [items]);
  const totalBudget10k = useMemo(
    () => items.reduce((sum, r) => sum + (r.budget_10k ?? 0), 0),
    [items],
  );

  const displayedItems = useMemo(() => {
    if (healthFilter === 'green') {
      return items.filter((r) => r.health === 'green');
    }
    if (healthFilter === 'risk') {
      return items.filter((r) => r.health === 'red' || r.health === 'yellow' || (r.milestone_overdue ?? 0) > 0);
    }
    return items;
  }, [items, healthFilter]);

  const displayedTotal = healthFilter === 'all' ? total : displayedItems.length;

  return (
    <>
      {/* 核心指标态势区（可交互联动筛选） */}
      <div className="ticket-stats-strip" style={{ marginBottom: 16 }}>
        <div
          className="ticket-stat-chip"
          onClick={resetAllFilters}
          style={{
            cursor: 'pointer',
            transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
            border: !status && healthFilter === 'all' && !mineOnly ? '1.5px solid #2563eb' : '1px solid #e2e8f0',
            background: !status && healthFilter === 'all' && !mineOnly ? '#f0f7ff' : '#ffffff',
            boxShadow: !status && healthFilter === 'all' && !mineOnly ? '0 2px 8px rgba(37, 99, 235, 0.12)' : undefined,
          }}
          title="点击查看全部项目"
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="ticket-stat-chip__label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ProjectOutlined style={{ color: '#2563eb' }} />
              全部项目总数
            </span>
            {!status && healthFilter === 'all' && !mineOnly && (
              <Badge status="processing" color="#2563eb" />
            )}
          </div>
          <div className="ticket-stat-chip__value font-mono">{total}</div>
          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 1 }}>所有生命周期状态</div>
        </div>

        <div
          className="ticket-stat-chip"
          onClick={() => {
            setHealthFilter('all');
            setStatus(status === 'active' ? undefined : 'active');
            setPage(1);
          }}
          style={{
            cursor: 'pointer',
            transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
            border: status === 'active' ? '1.5px solid #2563eb' : '1px solid #e2e8f0',
            background: status === 'active' ? '#f0f7ff' : '#ffffff',
            boxShadow: status === 'active' ? '0 2px 8px rgba(37, 99, 235, 0.12)' : undefined,
          }}
          title="点击快速筛选进行中项目"
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="ticket-stat-chip__label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#2563eb' }}>
              <SyncOutlined spin={status === 'active'} />
              实施进行中
            </span>
            {status === 'active' && <Badge status="processing" color="#2563eb" />}
          </div>
          <div className="ticket-stat-chip__value font-mono" style={{ color: '#2563eb' }}>
            {activeCount}
          </div>
          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 1 }}>在途交付与任务推进</div>
        </div>

        <div
          className="ticket-stat-chip"
          onClick={() => {
            setStatus(undefined);
            setHealthFilter(healthFilter === 'green' ? 'all' : 'green');
            setPage(1);
          }}
          style={{
            cursor: 'pointer',
            transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
            border: healthFilter === 'green' ? '1.5px solid #10b981' : '1px solid #e2e8f0',
            background: healthFilter === 'green' ? '#f0fdf4' : '#ffffff',
            boxShadow: healthFilter === 'green' ? '0 2px 8px rgba(16, 185, 129, 0.12)' : undefined,
          }}
          title="点击筛选健康推进正常项目"
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="ticket-stat-chip__label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#059669' }}>
              <CheckCircleOutlined />
              健康推进正常
            </span>
            {healthFilter === 'green' && <Badge status="processing" color="#10b981" />}
          </div>
          <div className="ticket-stat-chip__value font-mono" style={{ color: '#10b981' }}>
            {greenHealthCount}
          </div>
          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 1 }}>无关键阻碍绿灯</div>
        </div>

        <div
          className="ticket-stat-chip"
          onClick={() => {
            setStatus(undefined);
            setHealthFilter(healthFilter === 'risk' ? 'all' : 'risk');
            setPage(1);
          }}
          style={{
            cursor: 'pointer',
            transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
            border: healthFilter === 'risk' ? '1.5px solid #ef4444' : '1px solid #e2e8f0',
            background: healthFilter === 'risk' ? '#fef2f2' : '#ffffff',
            boxShadow: healthFilter === 'risk' ? '0 2px 8px rgba(239, 68, 68, 0.12)' : undefined,
          }}
          title="点击筛选存在黄红灯风险或里程碑逾期项目"
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span
              className="ticket-stat-chip__label"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                color: riskOrOverdueCount > 0 ? '#ef4444' : '#64748b',
              }}
            >
              <AlertOutlined />
              存在风险 / 逾期
            </span>
            {healthFilter === 'risk' && <Badge status="processing" color="#ef4444" />}
          </div>
          <div
            className="ticket-stat-chip__value font-mono"
            style={{ color: riskOrOverdueCount > 0 ? '#ef4444' : '#64748b' }}
          >
            {riskOrOverdueCount}
          </div>
          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 1 }}>需重点关注与协调</div>
        </div>

        <div className="ticket-stat-chip">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="ticket-stat-chip__label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <AccountBookOutlined style={{ color: '#64748b' }} />
              当前页投资总预算
            </span>
          </div>
          <div className="ticket-stat-chip__value font-mono" style={{ color: '#0f172a' }}>
            {totalBudget10k > 0 ? `${totalBudget10k.toFixed(1)} 万` : '-'}
          </div>
          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 1 }}>资金与成本规模</div>
        </div>
      </div>

      <div className="ticket-filter-bar" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
        <Space wrap size={10} style={{ alignItems: 'center' }}>
          <Input.Search
            placeholder={t('proj.searchPlaceholder')}
            allowClear
            value={q}
            onChange={(e) => setQ(e.target.value)}
            style={{ width: 220 }}
            onSearch={(v) => {
              setPage(1);
              setQ(v);
            }}
          />
          <Select
            placeholder={t('common.status')}
            allowClear
            style={{ width: 130 }}
            value={status}
            onChange={(v) => {
              setPage(1);
              setStatus(v);
            }}
            options={STATUS_KEYS.map((s) => ({ value: s, label: et.projectStatus(s) }))}
          />
          <Select
            placeholder={t('proj.portfolio')}
            allowClear
            showSearch
            optionFilterProp="label"
            style={{ width: 180 }}
            value={portfolioId}
            onChange={(v) => {
              setPage(1);
              setPortfolioId(v);
            }}
            options={portfolios.map((p) => ({ value: p.id, label: p.name }))}
          />
          <Button
            type={mineOnly ? 'primary' : 'default'}
            size="middle"
            onClick={() => {
              setPage(1);
              setMineOnly(!mineOnly);
            }}
            style={{ display: 'inline-flex', alignItems: 'center', borderRadius: 6 }}
          >
            {t('proj.mineOnly')}
          </Button>

          {hasActiveFilters && (
            <Button
              type="link"
              size="small"
              icon={<ClearOutlined />}
              onClick={resetAllFilters}
              style={{ color: '#ef4444', padding: '0 4px' }}
            >
              清除筛选
            </Button>
          )}

          <Button icon={<ReloadOutlined />} onClick={() => void load()}>
            {t('common.refresh')}
          </Button>
        </Space>

        {canCreate && (
          <Space size={8}>
            <Button
              icon={<DownloadOutlined />}
              onClick={() => void api.download('/projects/charter/template')}
            >
              {t('proj.charterTemplate')}
            </Button>
            <Button icon={<ImportOutlined />} onClick={() => setCharterOpen(true)}>
              {t('proj.charterImport')}
            </Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
              {t('proj.newProject')}
            </Button>
          </Space>
        )}
      </div>

      <Card className="bezel-card" bodyStyle={{ padding: 0 }}>
        <Table<ProjectRow>
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={displayedItems}
          standardToolbar={{ exportFileName: '项目清单', showSearch: false, showFilter: false }}
          sticky
          scroll={{ x: 'max-content' }}
          pagination={{
            current: page,
            pageSize,
            total: displayedTotal,
            showSizeChanger: true,
            showTotal: (n) => t('proj.totalN', { n }),
            onChange: (p, ps) => {
              setPage(p);
              setPageSize(ps);
            },
          }}
        />
      </Card>

      {/* 新建项目 Modal */}
      <Modal
        title={t('proj.newProject')}
        open={createOpen}
        width={560}
        onOk={() => void submitCreate()}
        confirmLoading={saving}
        onCancel={() => setCreateOpen(false)}
        destroyOnClose
      >
        <DocumentTypeHint documentType="project" />
        <Form<ProjectFormValues> form={form} layout="vertical" preserve={false}>
          <Form.Item
            name="name"
            label={t('proj.projectName')}
            rules={[
              { required: true, message: t('proj.projectNameRequired') },
              { min: 2, message: t('proj.min2') },
            ]}
          >
            <Input maxLength={200} placeholder={t('proj.projectName')} />
          </Form.Item>
          <Form.Item name="pm" label={t('proj.pm')} rules={[{ required: true, message: t('proj.pmRequired') }]}>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder={t('proj.selectMember')}
              options={members.map((m) => ({
                value: m.id,
                label: m.department_name ? `${m.name}（${m.department_name}）` : m.name,
              }))}
            />
          </Form.Item>
          <Form.Item
            name="planned"
            label={t('proj.planned')}
            rules={[{ required: true, message: t('proj.plannedRequired') }]}
          >
            <DatePicker.RangePicker style={{ width: '100%' }} />
          </Form.Item>
          {/* M16 关联来源需求：仅列 转项目管理 且未挂接项目的实现中需求 */}
          <Form.Item name="requirement_id" label={t('proj.linkReq')} extra={t('proj.linkReqHint')}>
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder={t('proj.linkReqPlaceholder')}
              options={linkableReqs.map((r) => ({
                value: r.id,
                label: `${r.requirement_code} ${r.title}`,
              }))}
            />
          </Form.Item>
          <Collapse
            ghost
            items={[
              {
                key: 'more',
                label: t('proj.moreOptions'),
                children: (
                  <>
                    <Form.Item name="portfolio_id" label={t('proj.belongPortfolio')}>
                      <Select
                        allowClear
                        showSearch
                        optionFilterProp="label"
                        placeholder={t('proj.selectPortfolio')}
                        options={portfolios.map((p) => ({ value: p.id, label: p.name }))}
                      />
                    </Form.Item>
                    <Form.Item name="service_item_id" label={t('proj.linkedService')}>
                      <Select
                        allowClear
                        showSearch
                        optionFilterProp="label"
                        placeholder={t('proj.selectService')}
                        options={serviceItems.map((i) => ({
                          value: i.id,
                          label: `${i.name}（${i.catalog_name ?? i.item_code}）`,
                        }))}
                      />
                    </Form.Item>
                    <Form.Item name="budget_10k" label={t('proj.budgetWan')}>
                      <InputNumber min={0} precision={2} style={{ width: '100%' }} />
                    </Form.Item>
                    <Form.Item name="description" label={t('proj.desc')}>
                      <Input.TextArea rows={3} maxLength={2000} />
                    </Form.Item>
                  </>
                ),
              },
            ]}
          />
        </Form>
      </Modal>

      <CharterImportModal open={charterOpen} onClose={() => setCharterOpen(false)} />

      <ReasonModal
        open={!!reasonOp}
        opLabel={reasonOp?.label ?? ''}
        projectName={reasonOp?.project.name ?? ''}
        onClose={() => setReasonOp(null)}
        onSubmit={async (reason) => {
          if (!reasonOp) return;
          await api.post(`/projects/${reasonOp.project.id}/transition`, {
            to: reasonOp.to,
            fields: { reason },
          });
          message.success(t('proj.actionOk'));
          setReasonOp(null);
          void load();
        }}
      />
      {/* 行内编辑（共享编辑弹窗） */}
      <ProjectEditModal
        project={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          void load();
        }}
      />
    </>
  );
}

// ---------------- 项目组合 ----------------

interface PortfolioFormValues {
  name: string;
  owner_id?: string;
  year?: string;
  description?: string;
  sort?: number;
}

function PortfolioPane() {
  const t = useT();
  const canCreate = useProjectPerm('create');
  const canEdit = useProjectPerm('edit');
  const canDelete = useProjectPerm('delete'); // M21：默认矩阵仅 admin
  const user = useAuthStore((s) => s.user);
  const isAdmin = !!user?.permissions?.['*'];

  const [items, setItems] = useState<Portfolio[]>([]);
  const [loading, setLoading] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);

  const [editing, setEditing] = useState<Portfolio | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<PortfolioFormValues>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getList<Portfolio>('/portfolios');
      setItems(res.items);
    } catch {
      // 已统一提示
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openModal = (row: Portfolio | null) => {
    setEditing(row);
    form.resetFields();
    if (row) {
      form.setFieldsValue({
        name: row.name,
        owner_id: row.owner_id ?? undefined,
        year: row.year ?? undefined,
        description: row.description ?? undefined,
        sort: row.sort,
      });
    }
    setModalOpen(true);
    if (members.length === 0) {
      api
        .getList<Member>('/members', { page: 1, page_size: 2000, scope: 'it' })
        .then((res) => setMembers(res.items))
        .catch(() => undefined);
    }
  };

  const submit = async () => {
    const values = await form.validateFields();
    const payload = {
      name: values.name,
      owner_id: values.owner_id ?? null,
      year: values.year ?? null,
      description: values.description || null,
      sort: values.sort ?? 0,
    };
    setSaving(true);
    try {
      if (editing) {
        await api.patch(`/portfolios/${editing.id}`, payload);
        message.success(t('proj.portfolioUpdated'));
      } else {
        await api.post('/portfolios', payload);
        message.success(t('proj.portfolioCreated'));
      }
      setModalOpen(false);
      void load();
    } catch {
      // 已统一提示
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnsType<Portfolio> = [
    {
      title: t('proj.col.name'),
      dataIndex: 'name',
      width: 200,
      ellipsis: true,
      render: (v: string, r) => (
        <Space size={4}>
          {v}
          {r.is_example && <ExampleTag />}
        </Space>
      ),
    },
    { title: t('proj.col.owner'), dataIndex: 'owner_name', width: 120, render: (v) => v || '-' },
    { title: t('proj.col.year'), dataIndex: 'year', width: 100, render: (v) => v || '-' },
    {
      title: t('proj.col.projectCount'),
      dataIndex: 'project_count',
      width: 90,
      render: (v: number, r) =>
        v > 0 ? <Link to={`/projects?portfolio=${r.id}`}>{v}</Link> : v,
    },
    { title: t('proj.col.desc'), dataIndex: 'description', width: 320, ellipsis: true, render: (v) => v || '-' },
    ...(canEdit || canDelete
      ? [
          {
            title: t('common.actions'),
            key: 'action',
            width: 120,
            render: (_: unknown, r: Portfolio) =>
              r.is_example && !isAdmin ? null : (
                <Space size={8}>
                  {canEdit && (
                    <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openModal(r)}>
                      {t('common.edit')}
                    </Button>
                  )}
                  {canDelete && (
                    <Popconfirm
                      title={t('proj.portfolioDeleteConfirm')}
                      onConfirm={async () => {
                        await api.delete(`/portfolios/${r.id}`);
                        message.success(t('common.deleted'));
                        void load();
                      }}
                    >
                      <Button type="link" size="small" danger style={{ padding: 0 }}>
                        {t('common.delete')}
                      </Button>
                    </Popconfirm>
                  )}
                </Space>
              ),
          } as ColumnsType<Portfolio>[number],
        ]
      : []),
  ];

  return (
    <>
      <Space style={{ marginBottom: 16, width: '100%', justifyContent: 'space-between' }}>
        <Button icon={<ReloadOutlined />} onClick={() => void load()}>
          {t('common.refresh')}
        </Button>
        {canCreate && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openModal(null)}>
            {t('proj.newPortfolio')}
          </Button>
        )}
      </Space>
      <Table<Portfolio> rowKey="id" loading={loading} columns={columns} dataSource={items} pagination={false} />

      <Modal
        title={editing ? t('proj.editPortfolio') : t('proj.newPortfolio')}
        open={modalOpen}
        onOk={() => void submit()}
        confirmLoading={saving}
        onCancel={() => setModalOpen(false)}
        destroyOnClose
      >
        <Form<PortfolioFormValues> form={form} layout="vertical" preserve={false}>
          <Form.Item name="name" label={t('proj.portfolioName')} rules={[{ required: true, message: t('proj.portfolioNameRequired') }]}>
            <Input maxLength={128} />
          </Form.Item>
          <Form.Item name="owner_id" label={t('proj.owner')}>
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder={t('proj.selectMember')}
              options={members.map((m) => ({
                value: m.id,
                label: m.department_name ? `${m.name}（${m.department_name}）` : m.name,
              }))}
            />
          </Form.Item>
          <Form.Item name="year" label={t('proj.year')}>
            <Input maxLength={16} placeholder={t('proj.yearPlaceholder')} />
          </Form.Item>
          <Form.Item name="description" label={t('proj.desc')}>
            <Input.TextArea rows={3} maxLength={1000} />
          </Form.Item>
          <Form.Item name="sort" label={t('proj.sort')}>
            <InputNumber min={0} style={{ width: 120 }} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

// ---------------- 页面：Tabs ----------------

/** 二级菜单页（M17）：项目列表 / 项目组合 由左侧导航直达，不再用页内 Tabs */
export default function Projects({ pane }: { pane: 'list' | 'portfolios' }) {
  const t = useT();
  return (
    <Card className="bezel-card" title={t(pane === 'portfolios' ? 'proj.tab.portfolios' : 'proj.tab.list')}>
      {pane === 'list' && <DocumentTypeHint documentType="project" />}
      {pane === 'portfolios' ? <PortfolioPane /> : <ProjectList />}
    </Card>
  );
}
