import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Card, Input, Select, Space, Tag } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { api } from '../../api/client';
import { useT } from '../../i18n';
import type { AuditLog } from '../../api/types';
import Table from '../../components/SortableTable';

const ACTION_COLORS: Record<string, string> = {
  create: 'green',
  update: 'blue',
  delete: 'red',
};

const ACTION_LABELS: Record<string, string> = {
  create: '新增 (create)',
  update: '更新 (update)',
  delete: '删除 (delete)',
  replace: '全量替换 (replace)',
  transition: '状态流转 (transition)',
  set_groups: '配置用户组 (set_groups)',
  set_members: '配置成员 (set_members)',
  set_departments: '配置部门 (set_departments)',
  login: '登录 (login)',
  logout: '登出 (logout)',
  update_preferences: '更新偏好 (update_preferences)',
  change_password: '修改密码 (change_password)',
  bind_feishu: '绑定飞书 (bind_feishu)',
  unbind_feishu: '解绑飞书 (unbind_feishu)',
  auto_provision_business_login: '自动开户 (auto_provision_business_login)',
  auto_map_external_identity: '关联外部身份 (auto_map_external_identity)',
  quick_close: '快速关闭 (quick_close)',
  auto_close: '自动关闭 (auto_close)',
  reopen: '重开单据 (reopen)',
};

const ENTITY_TYPE_LABELS: Record<string, string> = {
  auth_user: '系统用户 (auth_user)',
  org_member: '组织成员 (org_member)',
  department: '部门 (department)',
  role: '角色 (role)',
  user_group: '用户组 (user_group)',
  business_domain: '业务域 (business_domain)',
  external_identity: '外部身份 (external_identity)',
  feishu_config: '飞书集成 (feishu_config)',
  master_data: '数据字典 (master_data)',
  ticket: '工单 (ticket)',
  problem: '问题单 (problem)',
  change: '变更单 (change)',
  requirement: '需求 (requirement)',
  project: '项目 (project)',
  work_task: '工作任务 (work_task)',
  bug: '缺陷 (bug)',
  process_definition: '流程定义 (process_definition)',
};

export default function AuditLogs() {
  const t = useT();
  const [items, setItems] = useState<AuditLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [entityType, setEntityType] = useState('');
  const [action, setAction] = useState('');
  const [keyword, setKeyword] = useState('');
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<{ actions: string[]; entity_types: string[] }>({
    actions: [],
    entity_types: [],
  });

  useEffect(() => {
    void api
      .get<{ actions: string[]; entity_types: string[] }>('/admin/audit-logs/options')
      .then((res) => {
        if (res) setOptions(res);
      })
      .catch(() => {});
  }, []);

  const actionOptions = useMemo(() => {
    const allKeys = Array.from(new Set([...Object.keys(ACTION_LABELS), ...options.actions]));
    return allKeys.map((key) => ({
      value: key,
      label: ACTION_LABELS[key] ?? key,
    }));
  }, [options.actions]);

  const entityTypeOptions = useMemo(() => {
    const allKeys = Array.from(new Set([...Object.keys(ENTITY_TYPE_LABELS), ...options.entity_types]));
    return allKeys.map((key) => ({
      value: key,
      label: ENTITY_TYPE_LABELS[key] ?? key,
    }));
  }, [options.entity_types]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getList<AuditLog>('/admin/audit-logs', {
        page,
        page_size: pageSize,
        entity_type: entityType || undefined,
        action: action || undefined,
        keyword: keyword.trim() || undefined,
      });
      setItems(res.items);
      setTotal(res.total);
    } catch {
      // 已统一提示
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, entityType, action, keyword]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReset = () => {
    setKeyword('');
    setAction('');
    setEntityType('');
    setPage(1);
  };

  const columns: ColumnsType<AuditLog> = [
    {
      title: t('admin.audit.time'),
      dataIndex: 'created_at',
      width: 170,
      onCell: () => ({ className: 'cell-nowrap' }),
      render: (v: string) => (v ? dayjs(v).format('YYYY-MM-DD HH:mm:ss') : '-'),
    },
    { title: t('admin.audit.entityType'), dataIndex: 'entity_type', width: 140 },
    { title: t('admin.audit.entityId'), dataIndex: 'entity_id', width: 120, ellipsis: true },
    {
      title: t('admin.audit.action'),
      dataIndex: 'action',
      width: 160,
      render: (v: string) => <Tag color={ACTION_COLORS[v] ?? 'default'}>{v}</Tag>,
    },
    { title: t('admin.audit.actor'), dataIndex: 'actor_name', width: 120 },
    { title: t('admin.audit.summary'), dataIndex: 'summary', ellipsis: true },
  ];

  return (
    <Card title={t('admin.audit.title')}>
      <div style={{ marginBottom: 12 }}>
        <Space wrap size={10}>
          <Input.Search
            placeholder={t('admin.audit.keywordPlaceholder')}
            allowClear
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onSearch={() => {
              setPage(1);
              void load();
            }}
            style={{ width: 250 }}
          />
          <Select
            placeholder={t('admin.audit.actionPlaceholder')}
            allowClear
            showSearch
            style={{ width: 210 }}
            value={action || undefined}
            onChange={(v) => {
              setPage(1);
              setAction(v ?? '');
            }}
            options={actionOptions}
            filterOption={(input, option) =>
              String(option?.label ?? '').toLowerCase().includes(input.toLowerCase()) ||
              String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())
            }
          />
          <Select
            placeholder={t('admin.audit.entityTypePlaceholder')}
            allowClear
            showSearch
            style={{ width: 210 }}
            value={entityType || undefined}
            onChange={(v) => {
              setPage(1);
              setEntityType(v ?? '');
            }}
            options={entityTypeOptions}
            filterOption={(input, option) =>
              String(option?.label ?? '').toLowerCase().includes(input.toLowerCase()) ||
              String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())
            }
          />
          <Button icon={<ReloadOutlined />} onClick={handleReset}>
            {t('admin.audit.reset')}
          </Button>
        </Space>
      </div>
      <Table<AuditLog>
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={items}
        standardToolbar={{ exportFileName: '审计日志', showSearch: false, showFilter: false }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          showTotal: (n) => t('admin.total', { n }),
          onChange: (p, ps) => {
            setPage(p);
            setPageSize(ps);
          },
        }}
      />
    </Card>
  );
}
