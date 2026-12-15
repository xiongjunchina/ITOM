import { Button, Tooltip } from 'antd';
import { RobotOutlined } from '@ant-design/icons';
import { useT } from '../../i18n';
import { useAssistantStore } from '../../stores/assistant';
import './assistant.css';

export default function AssistantLauncher() {
  const t = useT();
  const { open, toggleOpen, mode } = useAssistantStore();

  const tooltipTitle = open
    ? t('assistant.mode.close')
    : `${t('assistant.launcher')}（${mode === 'docked' ? t('assistant.mode.docked') : t('assistant.mode.drawer')}）`;

  return (
    <Tooltip title={tooltipTitle} placement="bottom">
      <Button
        className={`assistant-launcher ${open ? 'assistant-launcher--active' : ''}`}
        icon={<RobotOutlined />}
        aria-label={t('assistant.launcher')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggleOpen}
      >
        <span className="assistant-launcher__label">{t('assistant.launcher')}</span>
      </Button>
    </Tooltip>
  );
}
