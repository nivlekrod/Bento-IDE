import { type ToolsSettingsDto } from '@bento/core-domain';
import { SwitchToggle } from '../../../shared/ui';
import { ToolBlock } from './ToolsSettingsParts';

const HOT_RELEASE_DESCRIPTION =
  'Para dias de muitos fixes seguidos: o Bento procura versão nova a cada 3 min (desligada, a cada 6 h). ' +
  'A versão baixada instala ao fechar o Bento ou pelo "Reiniciar agora" da barra da janela.';

/** Release rápida: o app instalado acompanha as releases do dia. */
export function HotReleaseBlock({
  settings,
  onChange
}: {
  readonly settings: ToolsSettingsDto | null;
  readonly onChange: (patch: Partial<ToolsSettingsDto>) => void;
}) {
  return (
    <ToolBlock
      title="Release rápida"
      description={HOT_RELEASE_DESCRIPTION}
      control={
        <SwitchToggle
          label="Release rápida"
          checked={settings?.hotRelease === true}
          disabled={!settings}
          onChange={(next) => onChange({ hotRelease: next })}
        />
      }
    />
  );
}
