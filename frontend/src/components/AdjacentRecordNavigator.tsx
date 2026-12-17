import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, InputNumber, Space, Spin, Tooltip } from 'antd';
import {
  DoubleLeftOutlined,
  DoubleRightOutlined,
  LeftOutlined,
  RightOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';

export interface StoredNavigationContext {
  scope: string;
  listPath: string;
  endpoint: string;
  params: Record<string, unknown>;
  pageSize: number;
  total: number;
  loadedMap: Record<number, string>;
  updatedAt: number;
}

export interface SaveListNavigationContextOptions {
  listPath: string;
  endpoint: string;
  params: Record<string, unknown>;
  page: number;
  pageSize: number;
  total: number;
  items: Array<string | number>;
}

export function saveListNavigationContext(
  scope: string,
  options: SaveListNavigationContextOptions,
) {
  if (typeof window === 'undefined' || !scope) return;
  try {
    const key = `nav_context:${scope}`;
    let loadedMap: Record<number, string> = {};
    const raw = sessionStorage.getItem(key);
    if (raw) {
      try {
        const prev = JSON.parse(raw) as StoredNavigationContext;
        // 如果端点与核心查询参数一致，则合并已加载缓存
        if (
          prev.endpoint === options.endpoint &&
          JSON.stringify(prev.params) === JSON.stringify(options.params)
        ) {
          loadedMap = prev.loadedMap || {};
        }
      } catch {
        loadedMap = {};
      }
    }
    const baseIndex = (options.page - 1) * options.pageSize;
    options.items.forEach((item, idx) => {
      loadedMap[baseIndex + idx] = String(item);
    });

    const context: StoredNavigationContext = {
      scope,
      listPath: options.listPath,
      endpoint: options.endpoint,
      params: options.params,
      pageSize: options.pageSize,
      total: options.total,
      loadedMap,
      updatedAt: Date.now(),
    };
    sessionStorage.setItem(key, JSON.stringify(context));
  } catch {
    // sessionStorage quota or security
  }
}

export function getStoredNavigationContext(scope: string): StoredNavigationContext | null {
  if (typeof window === 'undefined' || !scope) return null;
  try {
    const raw = sessionStorage.getItem(`nav_context:${scope}`);
    return raw ? (JSON.parse(raw) as StoredNavigationContext) : null;
  } catch {
    return null;
  }
}

export interface AdjacentRecordNavigatorProps {
  /** 业务域上下文标识，如 'tickets' | 'requirements' | 'projects' | 'problems' */
  scope: string;
  /** 当前详情记录 ID */
  currentId: string | number | undefined;
  /** 生成跳转路径的函数，例如 (id) => `/itsm/tickets/${id}` */
  onNavigatePath: (id: string) => string;
  /** 是否禁用（例如在编辑中或数据保存中） */
  disabled?: boolean;
}

export default function AdjacentRecordNavigator({
  scope,
  currentId,
  onNavigatePath,
  disabled = false,
}: AdjacentRecordNavigatorProps) {
  const navigate = useNavigate();
  const [context, setContext] = useState<StoredNavigationContext | null>(() =>
    getStoredNavigationContext(scope),
  );
  const [fetching, setFetching] = useState(false);

  // 监听当前记录在缓存中的全局索引
  const currentIndex = useMemo(() => {
    if (!context || !currentId) return -1;
    const strId = String(currentId);
    const entry = Object.entries(context.loadedMap).find(([_, id]) => id === strId);
    return entry ? Number(entry[0]) : -1;
  }, [context, currentId]);

  const total = context?.total ?? 0;
  const [inputNum, setInputNum] = useState<number>(currentIndex + 1);

  useEffect(() => {
    if (currentIndex >= 0) {
      setInputNum(currentIndex + 1);
    }
  }, [currentIndex]);

  const jumpToIndex = useCallback(
    async (targetIndex: number) => {
      if (!context || targetIndex < 0 || targetIndex >= total || targetIndex === currentIndex) {
        return;
      }
      // 1. 如果目标已在缓存中，直接就地无刷新跳转（replace: true，不污染浏览器历史栈）
      if (context.loadedMap[targetIndex]) {
        navigate(onNavigatePath(context.loadedMap[targetIndex]), { replace: true });
        return;
      }

      // 2. 如果目标属于跨页未加载数据，自动异步向后端请求该页
      setFetching(true);
      try {
        const targetPage = Math.floor(targetIndex / context.pageSize) + 1;
        const res = await api.getList<{ id: string | number }>(context.endpoint, {
          ...context.params,
          page: targetPage,
          page_size: context.pageSize,
        });

        const nextLoadedMap = { ...context.loadedMap };
        const baseIndex = (targetPage - 1) * context.pageSize;
        res.items.forEach((item, idx) => {
          nextLoadedMap[baseIndex + idx] = String(item.id);
        });

        const nextContext: StoredNavigationContext = {
          ...context,
          total: res.total,
          loadedMap: nextLoadedMap,
          updatedAt: Date.now(),
        };
        sessionStorage.setItem(`nav_context:${scope}`, JSON.stringify(nextContext));
        setContext(nextContext);

        const targetId = nextLoadedMap[targetIndex];
        if (targetId) {
          navigate(onNavigatePath(targetId), { replace: true });
        }
      } catch {
        // 请求失败保持当前
      } finally {
        setFetching(false);
      }
    },
    [context, currentIndex, navigate, onNavigatePath, scope, total],
  );

  const canPrev = currentIndex > 0;
  const canNext = currentIndex >= 0 && currentIndex < total - 1;
  const canFastPrev = currentIndex > 0;
  const canFastNext = currentIndex >= 0 && currentIndex < total - 1;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // 在输入框、文本域中打字时不触发快捷键翻页
      const active = document.activeElement;
      if (
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          (active as HTMLElement).isContentEditable)
      ) {
        return;
      }

      if (e.shiftKey && (e.key === '{' || e.key === '[') && canFastPrev && !disabled && !fetching) {
        e.preventDefault();
        void jumpToIndex(Math.max(0, currentIndex - 10));
      } else if (e.shiftKey && (e.key === '}' || e.key === ']') && canFastNext && !disabled && !fetching) {
        e.preventDefault();
        void jumpToIndex(Math.min(total - 1, currentIndex + 10));
      } else if (!e.shiftKey && e.key === '[' && canPrev && !disabled && !fetching) {
        e.preventDefault();
        void jumpToIndex(currentIndex - 1);
      } else if (!e.shiftKey && e.key === ']' && canNext && !disabled && !fetching) {
        e.preventDefault();
        void jumpToIndex(currentIndex + 1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    canFastNext,
    canFastPrev,
    canNext,
    canPrev,
    currentIndex,
    disabled,
    fetching,
    jumpToIndex,
    total,
  ]);

  // 若没有列表上下文，则静默不显示
  if (total <= 0 || currentIndex === -1) {
    return null;
  }

  return (
    <Space
      size={2}
      className="adjacent-record-nav"
      align="center"
      style={{
        background: 'rgba(241, 245, 249, 0.85)',
        padding: '2px 6px',
        borderRadius: 6,
        border: '1px solid #cbd5e1',
        display: 'inline-flex',
        alignItems: 'center',
      }}
    >
      {/* 快退 10 条 */}
      <Tooltip title={canFastPrev ? '快退 10 条 (Shift + [ )' : '无法快退'}>
        <Button
          size="small"
          type="text"
          icon={<DoubleLeftOutlined style={{ fontSize: 11 }} />}
          disabled={!canFastPrev || disabled || fetching}
          onClick={() => void jumpToIndex(Math.max(0, currentIndex - 10))}
          aria-label="快退10条"
          style={{ width: 22, height: 24, padding: 0 }}
        />
      </Tooltip>

      {/* 上一条 */}
      <Tooltip title={canPrev ? '上一条 ([ )' : '已是第一条'}>
        <Button
          size="small"
          type="text"
          icon={<LeftOutlined style={{ fontSize: 11 }} />}
          disabled={!canPrev || disabled || fetching}
          onClick={() => void jumpToIndex(currentIndex - 1)}
          aria-label="上一条"
          style={{ width: 22, height: 24, padding: 0 }}
        />
      </Tooltip>

      {/* 序号跳转与全局总数 */}
      <Space size={2} align="center">
        <InputNumber
          size="small"
          min={1}
          max={total}
          controls={false}
          value={inputNum}
          onChange={(val) => setInputNum(val ?? currentIndex + 1)}
          onPressEnter={(e) => {
            const target = Number((e.target as HTMLInputElement).value);
            if (target >= 1 && target <= total) {
              void jumpToIndex(target - 1);
            }
          }}
          onBlur={(e) => {
            const target = Number((e.target as HTMLInputElement).value);
            if (target >= 1 && target <= total && target - 1 !== currentIndex) {
              void jumpToIndex(target - 1);
            } else {
              setInputNum(currentIndex + 1);
            }
          }}
          disabled={disabled || fetching}
          style={{
            width: Math.max(38, String(total).length * 8 + 18),
            textAlign: 'center',
            height: 22,
            padding: 0,
            fontSize: 12,
            fontWeight: 600,
          }}
        />
        <span
          style={{
            fontSize: 12,
            fontWeight: 600,
            color: '#64748b',
            userSelect: 'none',
            paddingRight: 2,
            fontFamily: 'monospace',
          }}
        >
          / {total}
        </span>
      </Space>

      {/* 下一条 */}
      <Tooltip title={canNext ? '下一条 (] )' : '已是最后一条'}>
        <Button
          size="small"
          type="text"
          icon={<RightOutlined style={{ fontSize: 11 }} />}
          disabled={!canNext || disabled || fetching}
          onClick={() => void jumpToIndex(currentIndex + 1)}
          aria-label="下一条"
          style={{ width: 22, height: 24, padding: 0 }}
        />
      </Tooltip>

      {/* 快进 10 条 */}
      <Tooltip title={canFastNext ? '快进 10 条 (Shift + ] )' : '无法快进'}>
        <Button
          size="small"
          type="text"
          icon={<DoubleRightOutlined style={{ fontSize: 11 }} />}
          disabled={!canFastNext || disabled || fetching}
          onClick={() => void jumpToIndex(Math.min(total - 1, currentIndex + 10))}
          aria-label="快进10条"
          style={{ width: 22, height: 24, padding: 0 }}
        />
      </Tooltip>

      {fetching && <Spin size="small" style={{ marginLeft: 4 }} />}
    </Space>
  );
}
