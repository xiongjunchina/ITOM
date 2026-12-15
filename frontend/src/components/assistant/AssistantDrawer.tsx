import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Drawer, Empty, Grid, Input, Skeleton, Space, Tooltip, Typography } from 'antd';
import type { TextAreaRef } from 'antd/es/input/TextArea';
import {
  BorderRightOutlined,
  CloseOutlined,
  CompassOutlined,
  DeleteOutlined,
  RobotOutlined,
  SendOutlined,
  SplitCellsOutlined,
} from '@ant-design/icons';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AssistantStreamError,
  assistantApi,
  isAssistantActionId,
  isAssistantConfirmationToken,
  parseAssistantActionExpiry,
  streamAssistantMessage,
} from '../../api/assistant';
import type { AssistantBootstrap, AssistantServerMessage, AssistantSseEvent } from '../../api/types';
import { useT } from '../../i18n';
import { useLangStore } from '../../i18n/store';
import { useAssistantStore, type AssistantViewMode } from '../../stores/assistant';
import AssistantMessageList, { type AssistantMessageItem, type AssistantTimelineItem } from './AssistantMessageList';
import type { AssistantActionView } from './AssistantActionCard';
import {
  buildAssistantPageContext,
  redactAssistantInputForDisplay,
  safeAssistantNavigationPath,
} from './AssistantContext';
import './assistant.css';

interface Props {
  open?: boolean;
  onClose?: () => void;
  mode?: AssistantViewMode;
}

interface AssistantConversationTimelineProps {
  items: AssistantTimelineItem[];
  sending: boolean;
  onStart: () => void;
  onActionChange: (action: AssistantActionView) => void;
  onNavigate: (path: string) => void;
}

const MAX_VISIBLE_RESPONSE_CHARS = 512 * 1024;

type AssistantMessagePresentation = Pick<AssistantMessageItem, 'text' | 'authority' | 'authorityNotice'>;

function hasExactKeys(value: object, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function isNonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export { parseAssistantActionExpiry } from '../../api/assistant';

/** Accept only the two completed, server-owned authority envelopes. */
export function presentAssistantServerMessage(message: AssistantServerMessage | undefined): AssistantMessagePresentation {
  if (
    !message
    || !hasExactKeys(message, ['content', 'id', 'role', 'status'])
    || !isNonEmptyText(message.id)
    || message.role !== 'assistant'
    || message.status !== 'completed'
    || !message.content
    || typeof message.content !== 'object'
    || Array.isArray(message.content)
  ) {
    throw new AssistantStreamError('AI_ASSISTANT_STREAM_PAYLOAD', 'Invalid message');
  }
  const {
    action_id: actionId,
    advisory_text: advisoryText,
    authority,
    operation_status: operationStatus,
    text: authorityNotice,
  } = message.content;
  if (authority === 'advisory') {
    if (
      operationStatus !== 'not_executed'
      || !hasExactKeys(message.content, ['advisory_text', 'authority', 'operation_status', 'text'])
      || !isNonEmptyText(advisoryText)
      || !isNonEmptyText(authorityNotice)
    ) {
      throw new AssistantStreamError('AI_ASSISTANT_STREAM_PAYLOAD', 'Invalid advisory message');
    }
    return { text: advisoryText, authority, authorityNotice };
  }
  if (
    authority === 'server_preview'
    && operationStatus === 'prepared_not_executed'
    && hasExactKeys(message.content, ['action_id', 'authority', 'operation_status', 'text'])
    && isAssistantActionId(actionId)
    && isNonEmptyText(authorityNotice)
  ) {
    return { text: authorityNotice, authority };
  }
  throw new AssistantStreamError('AI_ASSISTANT_STREAM_PAYLOAD', 'Invalid message');
}

/** Server error details are untrusted; only the fixed localized client fallback is displayable. */
export function safeAssistantStreamErrorDetail(
  _data: Extract<AssistantSseEvent, { type: 'error' }>['data'],
  localizedFallback: string,
): string {
  return localizedFallback;
}

/** Remove only output created by the failed turn, then keep one safe no-action notice. */
export function discardFailedAssistantTurn(
  current: AssistantTimelineItem[],
  turnItemIds: ReadonlySet<string>,
  safeNotice: AssistantMessageItem,
): AssistantTimelineItem[] {
  return [
    ...current.filter((item) => !turnItemIds.has(item.id) && item.id !== safeNotice.id),
    safeNotice,
  ];
}

/** Keep action interaction tied directly to the current send state. */
export function AssistantConversationTimeline({
  items,
  sending,
  onStart,
  onActionChange,
  onNavigate,
}: AssistantConversationTimelineProps) {
  return (
    <AssistantMessageList
      items={items}
      actionInteractionDisabled={sending}
      onStart={onStart}
      onActionChange={onActionChange}
      onNavigate={onNavigate}
    />
  );
}

function clientMessageId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export default function AssistantDrawer({ open, onClose, mode }: Props) {
  const t = useT();
  const lang = useLangStore((state) => state.lang);
  const location = useLocation();
  const navigate = useNavigate();
  const screens = Grid.useBreakpoint();

  const store = useAssistantStore();
  const isOpen = open !== undefined ? open : store.open;
  const storeMode = store.mode;
  const targetMode = mode ?? storeMode;
  const effectiveMode: AssistantViewMode = screens.lg ? targetMode : 'drawer';
  const width = store.width;
  const setWidth = store.setWidth;
  const setStoreMode = store.setMode;

  const inputRef = useRef<TextAreaRef>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [bootstrap, setBootstrap] = useState<AssistantBootstrap | null>(null);
  const [bootstrapLoading, setBootstrapLoading] = useState(false);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [bootstrapError, setBootstrapError] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [items, setItems] = useState<AssistantTimelineItem[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [fallbackPath, setFallbackPath] = useState<string | null>(null);
  const [resizing, setResizing] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setBootstrapLoading(true);
    setBootstrapError(false);
    assistantApi.bootstrap()
      .then((value) => { if (active) setBootstrap(value); })
      .catch(() => { if (active) setBootstrapError(true); })
      .finally(() => { if (active) setBootstrapLoading(false); });
    return () => { active = false; };
  }, [isOpen]);

  useEffect(() => {
    if (!bootstrapLoading) {
      setShowSkeleton(false);
      return;
    }
    const timer = window.setTimeout(() => setShowSkeleton(true), 300);
    return () => window.clearTimeout(timer);
  }, [bootstrapLoading]);

  const close = useCallback(() => {
    abortRef.current?.abort();
    if (onClose) {
      onClose();
    } else {
      store.setOpen(false);
    }
  }, [onClose, store]);

  const toggleViewMode = useCallback(() => {
    const next: AssistantViewMode = effectiveMode === 'docked' ? 'drawer' : 'docked';
    setStoreMode(next);
  }, [effectiveMode, setStoreMode]);

  const go = useCallback((path: string) => {
    const safe = safeAssistantNavigationPath(path);
    if (!safe) return;
    if (effectiveMode === 'drawer') close();
    navigate(safe);
  }, [close, effectiveMode, navigate]);

  const updateAction = useCallback((next: AssistantActionView) => {
    setItems((current) => current.map((item) => (
      item.kind === 'action' && item.action.action_id === next.action_id ? { ...item, action: next } : item
    )));
  }, []);

  const send = async () => {
    const content = draft.trim();
    if (!content || sending || !bootstrap?.enabled) return;
    const pageContext = buildAssistantPageContext(location.pathname, {
      tab: new URLSearchParams(location.search).get('tab') ?? undefined,
    });
    const id = clientMessageId();
    const streamId = `stream-${id}`;
    const failureNoticeId = `stream-error-${id}`;
    const turnItemIds = new Set<string>();
    const appendBrokenStream = (detail?: string) => {
      const safeNotice: AssistantMessageItem = {
        kind: 'message',
        id: failureNoticeId,
        role: 'system',
        text: [detail, t('assistant.stream.noAction')].filter(Boolean).join(' '),
        error: true,
      };
      setItems((current) => discardFailedAssistantTurn(current, turnItemIds, safeNotice));
    };
    setDraft('');
    setFallbackPath(null);
    setSending(true);
    setItems((current) => [...current, {
      kind: 'message',
      id: `user-${id}`,
      role: 'user',
      text: redactAssistantInputForDisplay(content),
    }]);

    try {
      let activeConversationId = conversationId;
      if (!activeConversationId) {
        const created = await assistantApi.createConversation(lang === 'en' ? 'en' : 'zh-CN', pageContext);
        activeConversationId = created.id;
        setConversationId(created.id);
      }
      const controller = new AbortController();
      abortRef.current = controller;
      let visibleText = '';

      const onEvent = (event: AssistantSseEvent) => {
        if (event.type === 'delta') {
          if (typeof event.data.text !== 'string') throw new AssistantStreamError('AI_ASSISTANT_STREAM_PAYLOAD', 'Invalid delta');
          visibleText += event.data.text;
          if (visibleText.length > MAX_VISIBLE_RESPONSE_CHARS) {
            throw new AssistantStreamError('AI_ASSISTANT_STREAM_TEXT_TOO_LARGE', 'Assistant response exceeded its display limit');
          }
          turnItemIds.add(streamId);
          setItems((current) => {
            const existing = current.some((item) => item.kind === 'message' && item.id === streamId);
            if (!existing) return [...current, { kind: 'message', id: streamId, role: 'assistant', text: visibleText, streaming: true }];
            return current.map((item) => item.kind === 'message' && item.id === streamId
              ? { ...item, text: visibleText, streaming: true }
              : item);
          });
        }
        if (event.type === 'message') {
          const serverMessage = event.data.message;
          const presentation = presentAssistantServerMessage(serverMessage);
          const serverMessageItemId = `message-${id}-${serverMessage!.id}`;
          turnItemIds.add(streamId);
          turnItemIds.add(serverMessageItemId);
          setItems((current) => [
            ...current.filter((item) => !(item.kind === 'message' && item.id === streamId)),
            {
              kind: 'message',
              id: serverMessageItemId,
              role: 'assistant',
              ...presentation,
            },
          ]);
        }
        if (event.type === 'action') {
          const payload = event.data;
          if (
            typeof payload.action_id !== 'string'
            || payload.risk !== 'L3'
            || !payload.preview
            || typeof payload.preview !== 'object'
            || Array.isArray(payload.preview)
            || (payload.confirmation_token !== undefined && typeof payload.confirmation_token !== 'string')
          ) {
            throw new AssistantStreamError('AI_ASSISTANT_STREAM_PAYLOAD', 'Invalid action');
          }
          const expires = payload.confirmation_expires_at ?? payload.expires_at ?? null;
          const expiresAt = parseAssistantActionExpiry(expires);
          const confirmationToken = isAssistantConfirmationToken(payload.confirmation_token)
            ? payload.confirmation_token
            : undefined;
          if (confirmationToken && expiresAt === null) {
            throw new AssistantStreamError('AI_ASSISTANT_STREAM_PAYLOAD', 'Missing action expiry');
          }
          const action: AssistantActionView = {
            ...payload,
            confirmation_token: confirmationToken,
            status: confirmationToken ? 'prepared' : 'conflict',
            confirmation_expires_at: expires,
          };
          const actionItemId = `action-${id}-${action.action_id}`;
          turnItemIds.add(actionItemId);
          setItems((current) => [...current, { kind: 'action', id: actionItemId, action }]);
        }
        if (event.type === 'error') {
          const safeFallback = safeAssistantNavigationPath(event.data.fallback_path);
          if (safeFallback) setFallbackPath(safeFallback);
          appendBrokenStream(safeAssistantStreamErrorDetail(event.data, t('assistant.stream.error')));
        }
        if (event.type === 'done') {
          setItems((current) => current.map((item) => turnItemIds.has(item.id) && item.kind === 'message' && item.streaming
            ? { ...item, streaming: false }
            : item));
        }
      };

      await streamAssistantMessage({
        conversationId: activeConversationId,
        content,
        clientMessageId: id,
        pageContext,
        signal: controller.signal,
        onEvent,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        appendBrokenStream(t('assistant.stream.interrupted'));
      } else {
        appendBrokenStream(t('assistant.stream.broken'));
      }
    } finally {
      abortRef.current = null;
      setSending(false);
    }
  };

  const resetConversation = async () => {
    abortRef.current?.abort();
    if (conversationId) {
      setResetting(true);
      try {
        await assistantApi.archiveConversation(conversationId);
      } catch {
        setResetting(false);
        return;
      }
    }
    setConversationId(null);
    setItems([]);
    setFallbackPath(null);
    setResetting(false);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const startResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setResizing(true);
    const startX = e.clientX;
    const startWidth = width;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = startX - moveEvent.clientX;
      const newWidth = Math.max(380, Math.min(760, startWidth + delta));
      setWidth(newWidth);
    };

    const onMouseUp = () => {
      setResizing(false);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }, [setWidth, width]);

  // 解析当前页面上下文与快捷提问建议
  const pageContext = useMemo(() => {
    return buildAssistantPageContext(location.pathname, {
      tab: new URLSearchParams(location.search).get('tab') ?? undefined,
    });
  }, [location.pathname, location.search]);

  const pageContextLabel = useMemo(() => {
    switch (pageContext.page_type) {
      case 'ticket_detail': return lang === 'en' ? 'Ticket Detail' : '工单详情';
      case 'service_request_list': return lang === 'en' ? 'Tickets' : '服务工单';
      case 'requirement_detail': return lang === 'en' ? 'Requirement Cockpit' : '需求驾驶舱';
      case 'requirement_list': return lang === 'en' ? 'Requirements' : '需求列表';
      case 'project_detail': return lang === 'en' ? 'Project WBS' : '项目协同';
      case 'project_list': return lang === 'en' ? 'Projects' : '项目管理';
      case 'sla_board': return lang === 'en' ? 'SLA Radar' : 'SLA看板';
      case 'cmdb': return lang === 'en' ? 'CMDB Center' : 'CMDB资产';
      case 'development_tasks': return lang === 'en' ? 'Dev Tasks' : '开发任务';
      case 'delegated_tasks': return lang === 'en' ? 'Delegated Tasks' : '派驻任务';
      case 'dashboard': return lang === 'en' ? 'Dashboard' : '总览大屏';
      default: return lang === 'en' ? 'Current Page' : '当前页面';
    }
  }, [pageContext.page_type, lang]);

  const quickChips = useMemo(() => {
    switch (pageContext.page_type) {
      case 'requirement_detail':
        return lang === 'en'
          ? ['Audit architecture compliance & DMC', 'Breakdown agile WBS tasks', 'Summarize requirement facts']
          : ['评估需求方案与DMC边界', '一键拆解敏捷开发任务', '提炼核心诉求与验收标准'];
      case 'ticket_detail':
        return lang === 'en'
          ? ['Analyze SLA fulfillment risk', 'Draft technical solution', 'Check associated CMDB assets']
          : ['分析本工单SLA履约时限', '起草技术处理方案建议', '核验关联CMDB资产配置'];
      case 'project_detail':
        return lang === 'en'
          ? ['Analyze WBS milestone risk', 'Review deliverables & gates', 'Check budget & actual effort']
          : ['分析WBS里程碑延期风险', '梳理关键阶段交付物归档', '核查人力工时与预算偏离'];
      case 'sla_board':
        return lang === 'en'
          ? ['List overdue tickets today', 'Team SLA breach forecast']
          : ['汇总今日超时预警工单', '分析团队SLA达成走势'];
      case 'dashboard':
        return lang === 'en'
          ? ['Summarize my pending tasks', 'IT operations radar overview']
          : ['汇总今日待我处理事项', '查看IT运营综合健康度'];
      default:
        return lang === 'en'
          ? ['How do I use this page?', 'Search related tickets & requirements']
          : ['介绍当前页面的核心功能', '快捷检索相关的单据与记录'];
    }
  }, [pageContext.page_type, lang]);

  const body = useMemo(() => {
    if (bootstrapLoading) return showSkeleton ? <Skeleton active paragraph={{ rows: 7 }} /> : <div className="assistant-loading-placeholder" />;
    if (bootstrapError) {
      return <Alert showIcon type="error" message={t('assistant.bootstrap.error')} action={<Button onClick={close}>{t('common.close')}</Button>} />;
    }
    if (!bootstrap?.enabled) {
      return (
        <div className="assistant-unavailable">
          <Empty
            image={<RobotOutlined className="assistant-empty__icon" />}
            description={
              <Space direction="vertical" size={4}>
                <Typography.Text strong>{t('assistant.unavailable.title')}</Typography.Text>
                <Typography.Text type="secondary">{t('assistant.unavailable.description')}</Typography.Text>
              </Space>
            }
          >
            <Button type="primary" onClick={close}>{t('assistant.unavailable.action')}</Button>
          </Empty>
        </div>
      );
    }
    return (
      <AssistantConversationTimeline
        items={items}
        sending={sending}
        onStart={() => inputRef.current?.focus()}
        onActionChange={updateAction}
        onNavigate={go}
      />
    );
  }, [bootstrap, bootstrapError, bootstrapLoading, close, go, items, sending, showSkeleton, t, updateAction]);

  const composerDisabled = bootstrapLoading || bootstrapError || !bootstrap?.enabled;

  const headerTitle = (
    <Space size={8}>
      <RobotOutlined style={{ color: '#2563eb', fontSize: 16 }} />
      <span style={{ fontWeight: 600 }}>{t('assistant.title')}</span>
      <span className="assistant-context-chip" title={t('assistant.context.badge')}>
        <CompassOutlined style={{ fontSize: 11 }} />
        {pageContextLabel}
      </span>
    </Space>
  );

  const headerExtra = (
    <Space size={4}>
      {screens.lg && (
        <Tooltip
          title={effectiveMode === 'docked' ? t('assistant.mode.switchToDrawer') : t('assistant.mode.switchToDocked')}
          placement="bottom"
        >
          <Button
            type="text"
            size="small"
            icon={effectiveMode === 'docked' ? <BorderRightOutlined /> : <SplitCellsOutlined />}
            aria-label={effectiveMode === 'docked' ? t('assistant.mode.switchToDrawer') : t('assistant.mode.switchToDocked')}
            onClick={toggleViewMode}
          />
        </Tooltip>
      )}
      <Tooltip title={t('assistant.newConversation')} placement="bottom">
        <Button
          type="text"
          size="small"
          icon={<DeleteOutlined />}
          aria-label={t('assistant.newConversation')}
          loading={resetting}
          disabled={sending || resetting || items.length === 0}
          onClick={() => void resetConversation()}
        />
      </Tooltip>
      <Tooltip title={t('assistant.mode.close')} placement="bottom">
        <Button
          type="text"
          size="small"
          icon={<CloseOutlined />}
          aria-label={t('assistant.mode.close')}
          onClick={close}
        />
      </Tooltip>
    </Space>
  );

  const quickChipsSection = items.length === 0 && !bootstrapLoading && !!bootstrap?.enabled ? (
    <div className="assistant-quick-chips">
      <span className="assistant-quick-chips__title">{t('assistant.quickChips.title')}</span>
      <div className="assistant-quick-chips__list">
        {quickChips.map((chip) => (
          <button
            key={chip}
            type="button"
            className="assistant-quick-chip"
            onClick={() => {
              setDraft(chip);
              inputRef.current?.focus();
            }}
          >
            {chip}
          </button>
        ))}
      </div>
    </div>
  ) : null;

  const composerSection = (
    <div className="assistant-composer">
      {fallbackPath && (
        <Alert
          type="info"
          showIcon
          message={t('assistant.fallback.message')}
          action={<Button size="small" onClick={() => go(fallbackPath)}>{t('assistant.fallback.action')}</Button>}
        />
      )}
      <label className="assistant-visually-hidden" htmlFor="assistant-message-input">{t('assistant.input.label')}</label>
      <Input.TextArea
        ref={inputRef}
        id="assistant-message-input"
        value={draft}
        rows={3}
        maxLength={8000}
        showCount
        disabled={composerDisabled}
        placeholder={t('assistant.input.placeholder')}
        onChange={(event) => setDraft(event.target.value)}
        onPressEnter={(event) => {
          if (!event.shiftKey) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <div className="assistant-composer__footer">
        <Typography.Text type="secondary">{t('assistant.input.securityHint')}</Typography.Text>
        <Button
          type="primary"
          icon={<SendOutlined />}
          loading={sending}
          disabled={composerDisabled || !draft.trim()}
          onClick={() => void send()}
        >
          {t('assistant.send')}
        </Button>
      </div>
    </div>
  );

  // 分屏停靠模式（Docked Split-Pane）
  if (effectiveMode === 'docked') {
    if (!isOpen) return null;
    return (
      <aside
        className="assistant-docked-pane"
        style={{ width }}
        aria-label={t('assistant.title')}
      >
        <div
          className={`assistant-resizer ${resizing ? 'assistant-resizer--active' : ''}`}
          onMouseDown={startResize}
          title="拖拽调节宽度"
        />
        <div className="assistant-pane-container">
          <div className="assistant-pane-header">
            <div className="assistant-pane-header__title">{headerTitle}</div>
            {headerExtra}
          </div>
          <div className="assistant-pane-body">
            {quickChipsSection}
            {body}
          </div>
          <div className="assistant-pane-footer">
            {composerSection}
          </div>
        </div>
      </aside>
    );
  }

  // 抽屉浮窗模式（Floating Drawer）
  return (
    <Drawer
      className="assistant-drawer"
      title={headerTitle}
      extra={headerExtra}
      width={screens.sm ? Math.min(width, 560) : '100%'}
      open={isOpen}
      onClose={close}
      destroyOnClose={false}
      keyboard
      footer={<div className="assistant-pane-footer">{composerSection}</div>}
    >
      <div className="assistant-pane-container">
        <div className="assistant-pane-body">
          {quickChipsSection}
          {body}
        </div>
      </div>
    </Drawer>
  );
}
