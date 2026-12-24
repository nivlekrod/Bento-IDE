import { type BranchInfo, type GitBranchGateway } from '@bento/core-domain';
import { type GitRunner } from '../../../shared/gitRunner';


const LOCAL_PREFIX = 'refs/heads/';
const REMOTE_PREFIX = 'refs/remotes/';

interface RawRef {
  readonly ref: string;
  readonly isHead: boolean;
}

function parseRefs(stdout: string): ReadonlyArray<RawRef> {
  const refs: RawRef[] = [];
  for (const line of stdout.split('\n')) {
    const [ref, head] = line.split('|');
    if (ref && ref.length > 0) {
      refs.push({ ref, isHead: head?.trim() === '*' });
    }
  }
  return refs;
}

/** `refs/remotes/origin/feature/x` -> `feature/x`; `origin/HEAD` é ignorado. */
function remoteBranchName(ref: string): string | null {
  const withoutPrefix = ref.slice(REMOTE_PREFIX.length);
  const slash = withoutPrefix.indexOf('/');
  const name = slash === -1 ? '' : withoutPrefix.slice(slash + 1);
  return name.length === 0 || name === 'HEAD' ? null : name;
}

export class GitCliBranchAdapter implements GitBranchGateway {
  public constructor(private readonly git: GitRunner) {}

  public async listBranches(projectPath: string): Promise<ReadonlyArray<BranchInfo>> {
    let stdout: string;
    try {
      stdout = await this.git(projectPath, ['for-each-ref', '--format=%(refname)|%(HEAD)', 'refs/heads', 'refs/remotes']);
    } catch {
      return [];
    }

    const refs = parseRefs(stdout);
    const local = refs.filter((item) => item.ref.startsWith(LOCAL_PREFIX));
    const localNames = new Set(local.map((item) => item.ref.slice(LOCAL_PREFIX.length)));

    const branches: BranchInfo[] = local.map((item) => ({
      name: item.ref.slice(LOCAL_PREFIX.length),
      isCurrent: item.isHead,
      isRemoteOnly: false
    }));

    for (const item of refs) {
      const name = item.ref.startsWith(REMOTE_PREFIX) ? remoteBranchName(item.ref) : null;
      if (name && !localNames.has(name)) {
        localNames.add(name);
        branches.push({ name, isCurrent: false, isRemoteOnly: true });
      }
    }
    return branches;
  }
}
