import { useEffect, useMemo } from 'react';
import { Button, Tooltip, Space, Typography } from 'antd';
import { LeftOutlined, RightOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';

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

export function saveListNavigationContext(scope: string, ids: Array<string | number>) {
  if (typeof window === 'undefined' || !scope || !ids?.length) return;
  try {
    sessionStorage.setItem(`nav_context:${scope}`, JSON.stringify(ids.map(String)));
  } catch {
    // sessionStorage quota or security restrictions
  }
}

export function getAdjacentRecords(scope: string, currentId: string | number | undefined) {
  if (typeof window === 'undefined' || !currentId || !scope) {
    return { prevId: null, nextId: null, currentIndex: -1, totalCount: 0 };
  }
  try {
    const raw = sessionStorage.getItem(`nav_context:${scope}`);
    if (!raw) return { prevId: null, nextId: null, currentIndex: -1, totalCount: 0 };
    const ids: string[] = JSON.parse(raw);
    const strId = String(currentId);
    const index = ids.indexOf(strId);
    if (index === -1) {
      return { prevId: null, nextId: null, currentIndex: -1, totalCount: ids.length };
    }
    return {
      prevId: index > 0 ? ids[index - 1] : null,
      nextId: index < ids.length - 1 ? ids[index + 1] : null,
      currentIndex: index,
      totalCount: ids.length,
    };
  } catch {
    return { prevId: null, nextId: null, currentIndex: -1, totalCount: 0 };
  }
}

export default function AdjacentRecordNavigator({
  scope,
  currentId,
  onNavigatePath,
  disabled = false,
}: AdjacentRecordNavigatorProps) {
  const navigate = useNavigate();

  const { prevId, nextId, currentIndex, totalCount } = useMemo(
    () => getAdjacentRecords(scope, currentId),
    [scope, currentId],
  );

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
      if (e.key === '[' && prevId && !disabled) {
        e.preventDefault();
        navigate(onNavigatePath(prevId));
      } else if (e.key === ']' && nextId && !disabled) {
        e.preventDefault();
        navigate(onNavigatePath(nextId));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [prevId, nextId, disabled, onNavigatePath, navigate]);

  // 若没有列表上下文，则静默不显示，保持页面清爽
  if (totalCount <= 0 || currentIndex === -1) {
    return null;
  }

  return (
    <Space
      size={4}
      className="adjacent-record-nav"
      align="center"
      style={{
        background: 'rgba(241, 245, 249, 0.8)',
        padding: '2px 6px',
        borderRadius: 6,
        border: '1px solid #e2e8f0',
      }}
    >
      <Tooltip title={prevId ? '上一条 (快捷键: [ )' : '已是第一条'}>
        <Button
          size="small"
          type="text"
          icon={<LeftOutlined style={{ fontSize: 11 }} />}
          disabled={!prevId || disabled}
          onClick={() => prevId && navigate(onNavigatePath(prevId))}
          aria-label="上一条"
          style={{ width: 24, height: 24, padding: 0 }}
        />
      </Tooltip>
      <Typography.Text
        type="secondary"
        style={{
          fontSize: 12,
          userSelect: 'none',
          padding: '0 2px',
          whiteSpace: 'nowrap',
          fontFamily: 'monospace',
          fontWeight: 600,
          color: '#475569',
        }}
      >
        {currentIndex + 1} / {totalCount}
      </Typography.Text>
      <Tooltip title={nextId ? '下一条 (快捷键: ] )' : '已是最后一条'}>
        <Button
          size="small"
          type="text"
          icon={<RightOutlined style={{ fontSize: 11 }} />}
          disabled={!nextId || disabled}
          onClick={() => nextId && navigate(onNavigatePath(nextId))}
          aria-label="下一条"
          style={{ width: 24, height: 24, padding: 0 }}
        />
      </Tooltip>
    </Space>
  );
}
