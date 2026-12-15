import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Tag,
  TreeSelect,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined } from '@ant-design/icons';
import { api } from '../../api/client';
import type { BusinessDomain, Department, Member } from '../../api/types';
import { useT } from '../../i18n';
import Table from '../../components/SortableTable';

interface DomainForm {
  code: string;
  name: string;
  description?: string;
  owner_id?: string | null;
  team_member_ids?: string[];
  business_bdo_id?: string | null;
  department_ids: string[];
  include_children: boolean;
  sort?: number;
}

interface BusinessBdoCandidate {
  id: string;
  name: string;
  department_id: string;
  department_name: string;
}

export default function BusinessDomains() {
  const t = useT();
  const [items, setItems] = useState<BusinessDomain[]>([]);
  const [loading, setLoading] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [businessBdos, setBusinessBdos] = useState<BusinessBdoCandidate[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BusinessDomain | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<DomainForm>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getList<BusinessDomain>('/admin/business-domains');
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

  useEffect(() => {
    void Promise.all([
      api.getList<Member>('/members', { page: 1, page_size: 2000, scope: 'it' }).then((res) => setMembers(res.items)),
      api.getList<Department>('/admin/departments').then((res) => setDepartments(res.items)),
      api.getList<BusinessBdoCandidate>('/admin/business-domains/bdo-candidates').then((res) => setBusinessBdos(res.items)),
    ]).catch(() => undefined);
  }, []);

  const ownerOptions = useMemo(
    () =>
      members.map((m) => ({
        value: m.id,
        label: m.department_name ? `${m.name}（${m.department_name}）` : m.name,
      })),
    [members],
  );
  const departmentTree = useMemo(() => {
    const selectable = departments.filter((d) => d.active && d.dept_type === 'business');
    const ids = new Set(selectable.map((d) => d.id));
    return selectable.map((d) => ({
      id: d.id,
      pId: d.parent_id && ids.has(d.parent_id) ? d.parent_id : null,
      value: d.id,
      title: d.name,
    }));
  }, [departments]);
  const selectedDepartmentIds = Form.useWatch('department_ids', form) ?? [];
  const selectedIncludeChildren = Form.useWatch('include_children', form) ?? true;
  const businessBdoOptions = useMemo(() => {
    const roots = new Set(selectedDepartmentIds);
    if (roots.size === 0) return [];
    const scope = new Set(roots);
    if (selectedIncludeChildren) {
      const childrenByParent = new Map<string | null, string[]>();
      departments.filter((department) => department.active && department.dept_type === 'business').forEach((department) => {
        const children = childrenByParent.get(department.parent_id ?? null) ?? [];
        children.push(department.id);
        childrenByParent.set(department.parent_id ?? null, children);
      });
      const pending = [...roots];
      while (pending.length > 0) {
        const parentId = pending.pop()!;
        (childrenByParent.get(parentId) ?? []).forEach((childId) => {
          if (!scope.has(childId)) {
            scope.add(childId);
            pending.push(childId);
          }
        });
      }
    }
    return businessBdos
      .filter((candidate) => scope.has(candidate.department_id))
      .map((candidate) => ({
        value: candidate.id,
        label: `${candidate.name}（${candidate.department_name}）`,
      }));
  }, [businessBdos, departments, selectedDepartmentIds, selectedIncludeChildren]);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    setModalOpen(true);
  };

  const openEdit = (record: BusinessDomain) => {
    setEditing(record);
    form.setFieldsValue({
      code: record.code,
      name: record.name,
      description: record.description ?? undefined,
      owner_id: record.owner_id ?? undefined,
      team_member_ids: (record.members ?? []).map((m) => m.id),
      business_bdo_id: record.business_bdo_id ?? undefined,
      department_ids: (record.departments ?? []).map((d) => d.id),
      include_children: (record.departments ?? []).some((d) => d.include_children) || (record.departments ?? []).length === 0,
      sort: record.sort,
    });
    setModalOpen(true);
  };

  const handleSave = async () => {
    const values = await form.validateFields();
    const payload = {
      name: values.name,
      description: values.description ?? null,
      owner_id: values.owner_id ?? null,
      business_bdo_id: values.business_bdo_id ?? null,
      department_ids: values.department_ids ?? [],
      include_children: values.include_children ?? true,
      sort: values.sort ?? 0,
    };
    setSaving(true);
    try {
      let domainId = editing?.id;
      if (editing) {
        await api.patch(`/admin/business-domains/${editing.id}`, payload);
      } else {
        const created = await api.post<{ id: string }>('/admin/business-domains', { code: values.code, ...payload });
        domainId = created.id;
      }
      // 统一提交服务团队成员，一次性完成完整配置
      if (domainId) {
        await api.put(`/admin/business-domains/${domainId}/members`, {
          person_ids: values.team_member_ids ?? [],
        });
      }
      message.success(editing ? t('admin.domains.updated') : t('admin.domains.created'));
      setModalOpen(false);
      void load();
    } catch {
      // 已统一提示
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (record: BusinessDomain, checked: boolean) => {
    try {
      await api.patch(`/admin/business-domains/${record.id}`, { active: checked });
      message.success(checked ? t('admin.common.enabledMsg') : t('admin.common.disabledMsg'));
      setItems((prev) =>
        prev.map((d) => (d.id === record.id ? { ...d, active: checked } : d)),
      );
    } catch {
      // 已统一提示
    }
  };

  const handleDelete = async (record: BusinessDomain) => {
    await api.delete(`/admin/business-domains/${record.id}`);
    message.success(t('admin.domains.deleted'));
    void load();
  };

  const columns: ColumnsType<BusinessDomain> = [
    {
      title: t('admin.common.code'),
      dataIndex: 'code',
      width: 140,
      render: (v: string) => (
        <span className="font-mono text-xs text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
          {v}
        </span>
      ),
    },
    { title: t('admin.common.name'), dataIndex: 'name', width: 180 },
    {
      title: t('admin.domains.owner'),
      dataIndex: 'owner_name',
      width: 130,
      render: (v: string | null | undefined) => v || '-',
    },
    {
      title: t('admin.domains.businessBdo'),
      dataIndex: 'business_bdo_name',
      width: 120,
      render: (v: string | null | undefined) => v || '-',
    },
    {
      title: t('admin.domains.team'),
      dataIndex: 'members',
      render: (list: BusinessDomain['members']) =>
        (list ?? []).length === 0 ? (
          '-'
        ) : (
          <>
            {(list ?? []).map((m) => (
              <Tag key={m.id}>{m.name}</Tag>
            ))}
          </>
        ),
    },
    {
      title: t('admin.domains.departments'),
      dataIndex: 'departments',
      width: 300,
      render: (list: BusinessDomain['departments']) =>
        (list ?? []).length === 0 ? '-' : (list ?? []).map((d) => (
          <Tag key={d.id} color={d.active ? undefined : 'default'}>
            {d.name}{d.include_children ? t('admin.domains.childrenSuffix') : ''}
          </Tag>
        )),
    },
    {
      title: t('admin.common.description'),
      dataIndex: 'description',
      ellipsis: true,
      render: (v: string | null | undefined) => v || '-',
    },
    {
      title: t('admin.common.on'),
      dataIndex: 'active',
      width: 100,
      render: (_, record) => (
        <Switch
          checked={record.active}
          checkedChildren={t('admin.common.on')}
          unCheckedChildren={t('admin.common.off')}
          onChange={(checked) => void toggleActive(record, checked)}
        />
      ),
    },
    {
      title: t('common.actions'),
      key: 'action',
      width: 120,
      fixed: 'right',
      render: (_, record) => (
        <Space size={4}>
          <Button type="link" size="small" onClick={() => openEdit(record)}>
            {t('common.edit')}
          </Button>
          <Popconfirm title={t('admin.domains.deleteConfirm')} onConfirm={() => void handleDelete(record)}>
            <Button type="link" danger size="small">
              {t('common.delete')}
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Card
      title={t('admin.domains.title')}
      extra={
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
          {t('admin.domains.new')}
        </Button>
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message={t('admin.domains.alert')}
      />
      <Table<BusinessDomain>
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={items}
        standardToolbar={{ exportFileName: '业务服务域', searchPlaceholder: '搜索编码、名称、负责人或部门' }}
        pagination={false}
      />

      <Modal
        title={editing ? t('admin.domains.edit') : t('admin.domains.new')}
        open={modalOpen}
        onOk={() => void handleSave()}
        confirmLoading={saving}
        onCancel={() => setModalOpen(false)}
        destroyOnClose
      >
        <Form<DomainForm> form={form} layout="vertical" preserve={false} initialValues={{ sort: 0, department_ids: [], include_children: true }}>
          <Form.Item
            name="code"
            label={t('admin.common.code')}
            rules={[
              { required: true, message: t('admin.domains.codeRequired') },
              { pattern: /^[a-z0-9_-]{2,32}$/, message: t('admin.domains.codePattern') },
            ]}
          >
            <Input maxLength={32} disabled={!!editing} placeholder={t('admin.domains.codePlaceholder')} />
          </Form.Item>
          <Form.Item
            name="name"
            label={t('admin.common.name')}
            rules={[{ required: true, message: t('admin.domains.nameRequired') }]}
          >
            <Input maxLength={50} />
          </Form.Item>
          <Form.Item name="owner_id" label={t('admin.domains.ownerLabel')}>
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder={t('admin.domains.selectDigitalTeam')}
              options={ownerOptions}
            />
          </Form.Item>
          <Form.Item
            name="team_member_ids"
            label={t('admin.domains.team')}
            extra="从数字化团队中选择担任此业务域服务团队的成员（支持多选）"
          >
            <Select
              mode="multiple"
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder={t('admin.domains.selectTeam')}
              options={members.map((m) => ({
                value: m.id,
                label: m.department_name ? `${m.name}（${m.department_name}）` : m.name,
              }))}
              maxTagCount="responsive"
            />
          </Form.Item>
          <Form.Item name="department_ids" label={t('admin.domains.departments')}>
            <TreeSelect
              treeDataSimpleMode
              treeData={departmentTree}
              treeCheckable
              showCheckedStrategy={TreeSelect.SHOW_PARENT}
              showSearch
              treeNodeFilterProp="title"
              maxTagCount="responsive"
              placeholder={t('admin.domains.selectDepartments')}
              style={{ width: '100%' }}
            />
          </Form.Item>
          <Form.Item name="include_children" label={t('admin.domains.includeChildren')} valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item
            name="business_bdo_id"
            label={t('admin.domains.businessBdo')}
            extra={t('admin.domains.businessBdoHint')}
          >
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder={t('admin.domains.selectBusinessBdo')}
              options={businessBdoOptions}
            />
          </Form.Item>
          <Form.Item name="description" label={t('admin.common.description')}>
            <Input.TextArea rows={2} maxLength={200} />
          </Form.Item>
          <Form.Item name="sort" label={t('admin.common.sort')}>
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
