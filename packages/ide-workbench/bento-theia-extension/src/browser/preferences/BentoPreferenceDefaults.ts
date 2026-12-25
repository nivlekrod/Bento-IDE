import { type FrontendApplicationContribution } from '@theia/core/lib/browser';
import { PreferenceSchemaService } from '@theia/core/lib/common/preferences/preference-schema';
import { inject, injectable } from '@theia/core/shared/inversify';
import { loadCodeFont } from './loadCodeFont.js';
import { BENTO_PREFERENCE_DEFAULTS, PRETTIER_FORMATTER, PRETTIER_LANGUAGES } from './preferenceDefaults.js';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/400-italic.css';
import '@fontsource/jetbrains-mono/700.css';

/** Padrões do Bento (fonte, confiança da pasta, Vue, Prettier); a escolha salva nas configurações vence. */
@injectable()
export class BentoPreferenceDefaults implements FrontendApplicationContribution {
  @inject(PreferenceSchemaService)
  private readonly schema!: PreferenceSchemaService;

  public initialize(): void {
    for (const [key, value] of Object.entries(BENTO_PREFERENCE_DEFAULTS)) {
      this.schema.registerOverride(key, undefined, value);
    }
    for (const language of PRETTIER_LANGUAGES) {
      this.schema.registerOverride('editor.defaultFormatter', language, PRETTIER_FORMATTER);
    }
  }

  /** O Theia espera os `onStart` antes de montar o layout e abrir terminal. */
  public onStart(): Promise<void> {
    return loadCodeFont(document.fonts);
  }
}
