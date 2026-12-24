import { type ProgramLookup } from '../../../shared/programLookup';

/** Onde está o Claude Code desta máquina (cada sistema procura do jeito dele: `ProgramLookup`). */
export class ClaudeBinaryResolver {
  public constructor(private readonly programs: ProgramLookup) {}

  public async findBinary(binaryName: string): Promise<string | null> {
    return this.programs.find(binaryName);
  }

  public async findClaudeBinary(): Promise<string | null> {
    return this.findBinary('claude');
  }
}
