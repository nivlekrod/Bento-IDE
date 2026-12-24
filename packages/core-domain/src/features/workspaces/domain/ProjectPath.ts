import { baseName, err, isAbsolutePath, normalizeDirectory, ok, type Result, sameDirectory, ValueObject } from '../../../shared';
import { InvalidProjectPathError } from './WorkspaceErrors';

interface ProjectPathProps {
  readonly value: string;
}

/** Caminho POSIX digitado com `\` ou barra repetida vira o de sempre, com `/`. */
function normalizePosix(raw: string): string {
  return raw.replaceAll('\\', '/').replace(/\/+/g, '/');
}

export class ProjectPath extends ValueObject<ProjectPathProps> {
  private constructor(value: string) {
    super({ value });
  }

  public static create(raw: string): Result<ProjectPath, InvalidProjectPathError> {
    const trimmed = raw.trim();
    if (!isAbsolutePath(trimmed)) {
      return err(new InvalidProjectPathError('O caminho do projeto deve ser um caminho absoluto.'));
    }
    return ok(new ProjectPath(normalizeDirectory(trimmed.startsWith('/') ? normalizePosix(trimmed) : trimmed)));
  }

  /** Forma nativa do sistema (`C:\repo` ou `/repo`): é a que vai para o disco e para o git. */
  public get value(): string {
    return this.props.value;
  }

  public get folderName(): string {
    return baseName(this.value);
  }

  /** `C:\Repo` e `c:/repo` são a mesma pasta. */
  public override equals(other?: ValueObject<ProjectPathProps>): boolean {
    return other instanceof ProjectPath && sameDirectory(this.value, other.value);
  }
}
