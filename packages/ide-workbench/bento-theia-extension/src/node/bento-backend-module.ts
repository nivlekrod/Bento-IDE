import { ContainerModule, type interfaces } from '@theia/core/shared/inversify';
import {
  ShellProcess,
  ShellProcessFactory,
  ShellProcessOptions
} from '@theia/terminal/lib/node/shell-process.js';
import { BentoClaudeMultiAccountRouter } from './claude-router/BentoClaudeMultiAccountRouter.js';
import { SESSION_TARGET, SessionServiceProcess, type SessionTarget } from './session-service/SessionServiceProcess.js';
import { type SessionServiceAddress, sessionServiceOf } from './session-service/sessionView.js';
import { pythonShellEnv } from './tmux-terminal/PythonShellEnv.js';
import { TmuxSessionResolver } from './tmux-terminal/TmuxSessionResolver.js';

function applyClaudeRoutingEnv(
  baseEnv: { [key: string]: string | null } | undefined,
  router: BentoClaudeMultiAccountRouter
): { [key: string]: string | null } {
  const nextEnv: { [key: string]: string | null } = { ...(baseEnv ?? {}) };
  const routing = router.resolveActiveRouting();
  for (const removedKey of routing.removedEnvKeys) {
    nextEnv[removedKey] = null;
  }
  for (const [key, value] of Object.entries(routing.envOverrides)) {
    nextEnv[key] = value;
  }
  return nextEnv;
}

/** Shell sem sessão tmux do Bento: o virtualenv do projeto vem daqui (a sessão tmux já nasce com ele, R52). */
function withPythonEnv(
  cwd: string | undefined,
  env: { [key: string]: string | null }
): { [key: string]: string | null } {
  return cwd ? { ...env, ...pythonShellEnv(cwd, { ...process.env, ...env }) } : env;
}

/** Terminais do Claude (`*_claude`) e dos comandos dele (`*_cmd<n>`) já chegam com o `tmux attach`, nos dois sistemas. */
function claudeSessionOf(options: ShellProcessOptions): string | null {
  const args = Array.isArray(options.args) ? options.args : [];
  return args.includes('attach-session') ? (args.find((arg) => /_(claude|cmd\d+)$/.test(arg)) ?? null) : null;
}

function serviceTerminal(container: interfaces.Container, options: ShellProcessOptions, target: SessionTarget): ShellProcess {
  const child = container.createChild();
  child.bind(ShellProcessOptions).toConstantValue({ ...options, shell: 'bento-session', isPseudo: true });
  child.bind(SESSION_TARGET).toConstantValue(target);
  return child.get(SessionServiceProcess);
}

/** O terminal do tmux do Bento, ou o shell comum com o virtualenv do projeto. */
function shellOptions(options: ShellProcessOptions, socketPath: string, sessionName: string | null, env: { [key: string]: string | null }): ShellProcessOptions {
  return sessionName
    ? { ...options, env, shell: '/usr/bin/tmux', args: ['-S', socketPath, 'attach-session', '-t', sessionName] }
    : { ...options, env: withPythonEnv(typeof options.rootURI === 'string' ? options.rootURI : undefined, env) };
}

export default new ContainerModule((bind, _unbind, _isBound, rebind) => {
  const tmuxResolver = new TmuxSessionResolver();
  const claudeRouter = new BentoClaudeMultiAccountRouter();
  const service: SessionServiceAddress | null = sessionServiceOf(process.env);
  bind(SessionServiceProcess).toSelf().inTransientScope();

  rebind(ShellProcessFactory).toFactory((ctx) => (options: ShellProcessOptions) => {
    const claudeSession = claudeSessionOf(options);
    if (!service && claudeSession && options.shell?.endsWith('/tmux')) {
      const claudeChild = ctx.container.createChild();
      claudeChild.bind(ShellProcessOptions).toConstantValue(options);
      return claudeChild.get(ShellProcess);
    }
    const sessionName = typeof options.rootURI === 'string' ? tmuxResolver.resolveSessionForDirectory(options.rootURI) : null;
    const asked = claudeSession ?? sessionName;
    if (service && asked) {
      return serviceTerminal(ctx.container, options, { address: service, sessionName: asked });
    }
    const routedEnv = applyClaudeRoutingEnv(options.env, claudeRouter);
    const child = ctx.container.createChild();
    child.bind(ShellProcessOptions).toConstantValue(shellOptions(options, tmuxResolver.getSocketPath(), sessionName, routedEnv));
    return child.get(ShellProcess);
  });
});
