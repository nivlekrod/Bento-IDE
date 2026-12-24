import { Entity, err, ok, type Result } from '../../../shared';
import { Project, type ProjectSnapshot, type RepositorySettingsMap } from './Project';
import { ProjectPath } from './ProjectPath';
import {
  DuplicateProjectPathError,
  type InvalidProjectPathError,
  type InvalidWorkspaceNameError,
  ProjectNotFoundError
} from './WorkspaceErrors';
import { type WorkspaceColor } from './WorkspaceColor';
import { WorkspaceName } from './WorkspaceName';
import { normalizeReminders, type StoredReminder, type WorkspaceReminder } from './WorkspaceReminder';

export interface WorkspaceSnapshot {
  readonly id: string;
  readonly name: string;
  readonly projects: ReadonlyArray<ProjectSnapshot>;
  readonly createdAt: string;
  /** Linha de cor escolhida pela pessoa; ausente = sem cor. */
  readonly color?: WorkspaceColor;
  /** Lembretes (R79); ausente = nenhum. */
  readonly reminders?: ReadonlyArray<WorkspaceReminder>;
}

/** Como está no registro: tag antiga (texto) ainda pode aparecer e vira item ao ler. */
export type StoredWorkspaceSnapshot = Omit<WorkspaceSnapshot, 'reminders'> & { readonly reminders?: ReadonlyArray<StoredReminder> };

export interface CreateWorkspaceParams {
  readonly id: string;
  readonly name: WorkspaceName;
  readonly projects?: ReadonlyArray<Project>;
  readonly createdAt?: string;
}

export class Workspace extends Entity<string> {
  private _name: WorkspaceName;
  private readonly _projects: Project[];
  private readonly _createdAt: string;
  private _color: WorkspaceColor | null = null;
  private _reminders: WorkspaceReminder[] = [];

  private constructor(
    id: string,
    name: WorkspaceName,
    projects: ReadonlyArray<Project>,
    createdAt: string
  ) {
    super(id);
    this._name = name;
    this._projects = [...projects];
    this._createdAt = createdAt;
  }

  public static create(params: CreateWorkspaceParams): Workspace {
    const createdAt = params.createdAt ?? new Date().toISOString();
    return new Workspace(params.id, params.name, params.projects ?? [], createdAt);
  }

  public static rehydrate(
    snapshot: StoredWorkspaceSnapshot
  ): Result<Workspace, InvalidWorkspaceNameError | InvalidProjectPathError> {
    const nameResult = WorkspaceName.create(snapshot.name);
    if (!nameResult.ok) {
      return err(nameResult.error);
    }

    const projects: Project[] = [];
    for (const projectSnap of snapshot.projects) {
      const projectResult = Project.rehydrate(projectSnap);
      if (!projectResult.ok) {
        return err(projectResult.error);
      }
      projects.push(projectResult.value);
    }

    const workspace = new Workspace(snapshot.id, nameResult.value, projects, snapshot.createdAt);
    workspace._color = snapshot.color ?? null;
    workspace._reminders = normalizeReminders(snapshot.reminders ?? [], snapshot.createdAt);
    return ok(workspace);
  }

  public get name(): WorkspaceName {
    return this._name;
  }

  public get projects(): ReadonlyArray<Project> {
    return [...this._projects];
  }

  public get createdAt(): string {
    return this._createdAt;
  }

  public get color(): WorkspaceColor | null {
    return this._color;
  }

  public setColor(color: WorkspaceColor | null): void {
    this._color = color;
  }

  public get reminders(): ReadonlyArray<WorkspaceReminder> {
    return [...this._reminders];
  }

  /** Lista já conferida pelas regras de `WorkspaceReminder` (limpa de novo por segurança). */
  public setReminders(reminders: ReadonlyArray<WorkspaceReminder>): void {
    this._reminders = normalizeReminders(reminders, this._createdAt);
  }

  public rename(newName: WorkspaceName): void {
    this._name = newName;
  }

  public hasProjectPath(path: ProjectPath): boolean {
    return this._projects.some((project) => project.path.equals(path));
  }

  public attachProject(project: Project): Result<Project, DuplicateProjectPathError> {
    if (this.hasProjectPath(project.path)) {
      return err(new DuplicateProjectPathError(project.path.value));
    }

    this._projects.push(project);
    return ok(project);
  }

  public updateProjectMainBranches(
    projectId: string,
    branches: ReadonlyArray<string>
  ): Result<Project, ProjectNotFoundError> {
    return this.updateProject(projectId, (project) => project.withMainBranches(branches));
  }

  public updateProjectSharedPaths(
    projectId: string,
    paths: ReadonlyArray<string>
  ): Result<Project, ProjectNotFoundError> {
    return this.updateProject(projectId, (project) => project.withSharedPaths(paths));
  }

  public updateProjectRepositorySettings(
    projectId: string,
    settings: RepositorySettingsMap
  ): Result<Project, ProjectNotFoundError> {
    return this.updateProject(projectId, (project) => project.withRepositorySettings(settings));
  }

  private updateProject(
    projectId: string,
    change: (project: Project) => Project
  ): Result<Project, ProjectNotFoundError> {
    const index = this._projects.findIndex((project) => project.id === projectId);
    const current = this._projects[index];
    if (!current) {
      return err(new ProjectNotFoundError(projectId));
    }
    const updated = change(current);
    this._projects[index] = updated;
    return ok(updated);
  }

  public removeProject(projectId: string): Result<Project, ProjectNotFoundError> {
    const index = this._projects.findIndex((project) => project.id === projectId);
    if (index === -1) {
      return err(new ProjectNotFoundError(projectId));
    }

    const removed = this._projects[index];
    if (!removed) {
      return err(new ProjectNotFoundError(projectId));
    }

    this._projects.splice(index, 1);
    return ok(removed);
  }

  public toSnapshot(): WorkspaceSnapshot {
    return {
      id: this.id,
      name: this._name.value,
      projects: this._projects.map((project) => project.toSnapshot()),
      createdAt: this._createdAt,
      ...(this._color ? { color: this._color } : {}),
      ...(this._reminders.length > 0 ? { reminders: [...this._reminders] } : {})
    };
  }
}
