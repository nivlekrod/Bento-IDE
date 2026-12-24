import { useEffect, useState } from 'react';
import { type ToolsSettingsDto } from '@bento/core-domain';
import { useToolsSettings } from '../hooks/useToolsSettings';
import { useAppVersionLabel } from '../../app-release';
import { BLOCK_DESCRIPTION, BROWSER_DESCRIPTION, IDE_DESCRIPTION, LEAN_DESCRIPTION } from './toolsCatalog';
import { BROWSER_TOOL_GROUPS, IDE_TOOL_GROUPS } from './mcpToolCatalog';
import { CommandMirrorBlocks } from './CommandMirrorBlocks';
import { HotReleaseBlock } from './HotReleaseBlock';
import { RestoreAfterRebootBlock } from './RestoreAfterRebootBlock';
import { AutoInstallSkillsBlock } from './AutoInstallSkillsBlock';
import { SwitchToggle } from '../../../shared/ui';
import { ToolBlock } from './ToolsSettingsParts';

export interface ToolsSettingsModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

/** Ferramentas (servidores MCP) do Claude aberto pelo Bento, com o que liga e desliga. */
export function ToolsSettingsModal({ open, onClose }: ToolsSettingsModalProps) {
  const { settings, error, update } = useToolsSettings();
  const versionLabel = useAppVersionLabel();
  const [changed, setChanged] = useState(false);

  useEffect(() => {
    if (!open) {
      setChanged(false);
      return undefined;
    }
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const change = async (patch: Partial<ToolsSettingsDto>) => {
    if (await update(patch)) {
      setChanged(true);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ferramentas"
      data-testid="tools-settings-modal"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[min(84vh,calc(100vh-2rem))] w-full max-w-2xl flex-col overflow-hidden rounded-md border border-white/[0.14] bg-[#181a1f] text-xs shadow-2xl"
      >
        <header className="flex h-7 shrink-0 items-stretch border-b border-white/[0.08] bg-[#1b1d23] text-[11px]">
          <span className="flex shrink-0 items-center bg-violet-300 px-2.5 font-medium text-zinc-900">Ferramentas</span>
          <span className="flex flex-1 items-center px-2.5 text-zinc-400">Servidores MCP do Claude do Bento{versionLabel}</span>
          <button
            type="button"
            aria-label="Fechar Ferramentas"
            onClick={onClose}
            className="shrink-0 cursor-pointer px-2.5 text-zinc-500 hover:text-zinc-100"
          >
            ✕
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
          <ToolBlock
            title="bento-ide"
            description={IDE_DESCRIPTION}
            groups={IDE_TOOL_GROUPS}
            control={<span className="text-[11px] text-zinc-500">sempre ligado</span>}
          />
          <ToolBlock
            title="bento-browser"
            description={BROWSER_DESCRIPTION}
            groups={BROWSER_TOOL_GROUPS}
            control={
              <SwitchToggle
                label="Navegador da aba (bento-browser)"
                checked={settings?.browserEnabled ?? false}
                disabled={!settings}
                onChange={(next) => void change({ browserEnabled: next })}
              />
            }
          />
          {settings?.browserEnabled ? (
            <ToolBlock
              title="Navegador econômico"
              description={LEAN_DESCRIPTION}
              control={
                <SwitchToggle
                  label="Navegador econômico"
                  checked={settings.browserLean}
                  disabled={false}
                  onChange={(next) => void change({ browserLean: next })}
                />
              }
            />
          ) : null}
          <ToolBlock
            title="Bloquear navegadores concorrentes"
            description={BLOCK_DESCRIPTION}
            control={
              <SwitchToggle
                label="Bloquear navegadores concorrentes"
                checked={settings?.blockCompetingBrowsers ?? false}
                disabled={!settings}
                onChange={(next) => void change({ blockCompetingBrowsers: next })}
              />
            }
          />
          <CommandMirrorBlocks settings={settings} onChange={(patch) => void change(patch)} />
          <RestoreAfterRebootBlock settings={settings} onChange={(patch) => void change(patch)} />
          <AutoInstallSkillsBlock settings={settings} onChange={(patch) => void change(patch)} />
          <HotReleaseBlock settings={settings} onChange={(patch) => void change(patch)} />
          {error ? <p role="alert" className="px-1 text-[11px] text-rose-300">{error}</p> : null}
        </div>

        {changed ? (
          <footer data-testid="tools-settings-restart-hint" className="shrink-0 border-t border-white/[0.08] px-3 py-2 text-[11px] text-zinc-400">
            Vale para o próximo Claude de cada aba: use ↺ ao lado do CLI para reiniciar.
          </footer>
        ) : null}
      </div>
    </div>
  );
}
