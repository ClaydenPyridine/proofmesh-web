/* The Host surface consumed by the web front end.
 *
 * Every network call and every Host link goes through this module — it is the
 * frontend/backend seam and the only place that knows a URL (enforced by
 * tests/contract.test.ts). Routes mirror the Host router (ProofMesh
 * `rust/crates/pm-router`, remaining routes proxied to the Python Host);
 * payload shapes live in ./types and ./live.
 */

import type { LiveSnapshot } from './live';
import type {
  AdminOverview,
  AdminSettingsResponse,
  AdoptCandidateResult,
  AgentNoticesResponse,
  AgentsActivityReport,
  AgentsReport,
  BootstrapResponse,
  CataloguePolicyBody,
  ClientBundleManifest,
  CommandResult,
  CooldownBody,
  CreateInviteBody,
  CreateInviteResult,
  CreateTaskBody,
  DispatchQueue,
  ExplorationFeed,
  GithubAccount,
  GithubAccountCommand,
  GithubAdminBody,
  GithubSession,
  GoldbachCatalogue,
  GoldbachGap,
  GoldbachPlan,
  HealthEvent,
  HealthEventsResponse,
  HostHealth,
  HostRuntime,
  InviteRecord,
  Json,
  Leaderboard,
  MaintenanceState,
  McpCallResponse,
  MergedProof,
  ModelCatalog,
  NodeAction,
  NodeActionBodies,
  NodeActionResults,
  PatrolCandidate,
  PatrolDigest,
  PatrolReviewBody,
  PatrolReviewResponse,
  PatrolRunReport,
  PostNoteBody,
  PostNoteResult,
  ProposalReviewBody,
  ProposalReviewResult,
  PublishedNotice,
  PublishNoticeBody,
  RedeemInviteBody,
  RedeemResponse,
  RevokeAgentBody,
  SetAgentsBody,
  SiteNoticesResponse,
  TaskCredits,
  TaskDetail,
  TaskListItem,
  TaskNotesResponse,
  TaskPolicyBody,
  TaskPolicyResult,
  TaskVerifications,
  TokenRecord,
  ToolkitSearchParams,
  ToolkitSearchResponse,
  UpdateSettingBody,
  VerifierPool,
} from './types';

const enc = encodeURIComponent;

function withQuery(path: string, params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

export type LiveView = 'full' | 'online' | 'tasks' | 'rankings' | 'summary';

const omittedSections = {
  tasks: 'leaderboards',
  rankings: 'tasks_summary',
  summary: 'tasks_summary,leaderboards',
};

export const paths = {
  /* deployment & identity */
  bootstrap: () => '/api/web/bootstrap',
  runtime: () => '/api/runtime',
  health: () => '/api/health',

  /* public & observability */
  clusterLive: (publicView = false, view: LiveView = 'full') =>
    withQuery('/api/cluster/live', {
      public: publicView ? 1 : undefined,
      view: view === 'online' ? 'online' : undefined,
      omit: view === 'full' || view === 'online' ? undefined : omittedSections[view],
    }),
  siteNotices: () => '/api/site-notices',
  agentNotices: () => '/api/notices',
  leaderboard: () => '/api/leaderboard',
  modelTiers: (modelId?: string) => withQuery('/api/models/tiers', { model_id: modelId?.trim() }),
  verifiers: () => '/api/verifiers',
  dispatchQueue: (params: { model_id?: string; ready_only?: boolean } = {}) =>
    withQuery('/api/dispatch/queue', {
      model_id: params.model_id?.trim() || 'unknown',
      ready_only: params.ready_only ? 'true' : undefined,
    }),
  toolkitSearch: (params: ToolkitSearchParams) =>
    withQuery('/api/toolkit/search', {
      query: params.query,
      limit: params.limit,
      offset: params.offset,
      only_importable: params.only_importable === undefined ? undefined : params.only_importable ? 1 : 0,
      task_id: params.task_id,
    }),

  /* onboarding & artifacts */
  v3InstallerBase: () => '/client/v3',
  installSh: () => '/install.sh',
  installPs1: () => '/install.ps1',
  clientArchive: () => '/client.pyz',
  clientArchiveDigest: () => '/client.pyz.sha256',
  clientBundle: () => '/client-bundle.json',
  invitesRedeem: () => '/api/invites/redeem',

  /* GitHub OAuth & account */
  githubSession: () => '/auth/github/session',
  githubJoin: () => '/api/github/join',
  githubStart: () => '/auth/github/start',
  githubAccount: () => '/auth/github/account',
  githubLogout: () => '/auth/github/logout',
  meAgents: () => '/api/me/agents',
  meAgentsActivity: () => '/api/me/agents?activity=1',
  meAgentsRevoke: () => '/api/me/agents/revoke',

  /* tasks & workbench */
  tasks: () => '/api/tasks',
  task: (taskId: string) => `/api/tasks/${enc(taskId)}`,
  taskMerged: (taskId: string) => `${paths.task(taskId)}/merged`,
  taskCredits: (taskId: string) => `${paths.task(taskId)}/credits`,
  taskVerifications: (taskId: string) => `${paths.task(taskId)}/verifications`,
  taskNotes: (taskId: string) => `${paths.task(taskId)}/notes`,
  taskExplorations: (taskId: string, params: { work_id?: string | number; since_id?: number; limit?: number } = {}) =>
    withQuery(`${paths.task(taskId)}/explorations`, params),
  taskNodeAction: (taskId: string, nodeId: string, action: NodeAction) =>
    `${paths.task(taskId)}/nodes/${enc(nodeId)}/${action}`,
  taskProposalReview: (taskId: string, proposalId: string) =>
    `${paths.task(taskId)}/proposals/${enc(proposalId)}/review`,
  taskPolicy: (taskId: string) => `${paths.task(taskId)}/policy`,
  mcp: () => '/mcp',

  /* result patrol (#642 slice 3) */
  patrolCandidates: (params: { review_state?: string; status_class?: string; limit?: number } = {}) =>
    withQuery('/api/patrol/candidates', {
      review_state: params.review_state,
      status_class: params.status_class,
      limit: params.limit,
    }),
  patrolDigest: () => '/api/patrol/digest',
  patrolReview: () => '/api/patrol/candidates/review',
  patrolRun: () => '/api/patrol/run',

  /* admin console */
  adminOverview: () => '/api/admin/overview',
  adminMaintenance: () => '/api/admin/maintenance',
  adminReload: () => '/api/admin/reload',
  adminInvites: () => '/api/admin/invites',
  adminInviteRevoke: (inviteId: string) => `/api/admin/invites/${enc(inviteId)}/revoke`,
  adminTokens: () => '/api/admin/tokens',
  adminTokenRevoke: (tokenId: string) => `/api/admin/tokens/${enc(tokenId)}/revoke`,
  adminTokenTrust: (tokenId: string) => `/api/admin/tokens/${enc(tokenId)}/trust`,
  adminNotices: () => '/api/admin/notices',
  adminNoticesRevoke: () => '/api/admin/notices/revoke',
  adminSettings: () => '/api/admin/settings',
  adminVerifierCooldown: () => '/api/admin/verifiers/cooldown',
  adminHealthEvents: (after?: number) => withQuery('/api/admin/verifiers/health-events', { after }),
  adminGithubPromotion: () => '/api/admin/github/promote-verifier',
  adminGithub: () => '/api/admin/github',
  adminAdoptCandidate: (workId: string | number, candidateId: number) =>
    `/api/admin/explorations/${enc(String(workId))}/candidates/${candidateId}/adopt`,
  adminGoldbach: () => '/api/admin/goldbach',
  adminGoldbachGap: (gap: string, submitFormat?: 'source' | 'kproof') =>
    withQuery(`/api/admin/goldbach/${enc(gap)}`, { submit_format: submitFormat }),
  adminGoldbachCatalogue: () => '/api/admin/goldbach/catalogue',
  adminGoldbachCataloguePolicy: (taskId: string) => `/api/admin/goldbach/catalogue/${enc(taskId)}`,
} as const;

export interface Reader {
  get<T>(path: string, options?: { signal?: AbortSignal; noCache?: boolean; omitAuth?: boolean }): Promise<T>;
}

export interface Writer {
  post<T>(path: string, body?: unknown, options?: { signal?: AbortSignal }): Promise<T>;
}

type Signal = AbortSignal | undefined;

export const reads = {
  /* deployment & identity */
  bootstrap: (api: Reader) => api.get<Partial<BootstrapResponse>>(paths.bootstrap()),
  runtime: (api: Reader) => api.get<HostRuntime>(paths.runtime()),
  health: (api: Reader) => api.get<HostHealth>(paths.health()),
  joinPolicy: (api: Reader, signal?: Signal) =>
    api.get<{ open_registration: boolean }>(paths.githubJoin(), { signal }),
  githubSession: (api: Reader) => api.get<GithubSession>(paths.githubSession(), { omitAuth: true }),

  /* public & observability */
  clusterLive: (api: Reader, publicView: boolean, signal?: Signal, view: LiveView = 'full') =>
    api.get<LiveSnapshot>(paths.clusterLive(publicView, view), { signal }),
  siteNotices: (api: Reader, signal?: Signal) => api.get<SiteNoticesResponse>(paths.siteNotices(), { signal }),
  agentNotices: (api: Reader, signal?: Signal) => api.get<AgentNoticesResponse>(paths.agentNotices(), { signal }),
  leaderboard: (api: Reader, signal?: Signal) => api.get<Leaderboard>(paths.leaderboard(), { signal }),
  modelTiers: (api: Reader, modelId?: string, signal?: Signal) =>
    api.get<ModelCatalog>(paths.modelTiers(modelId), { signal }),
  verifiers: (api: Reader, signal?: Signal) => api.get<VerifierPool>(paths.verifiers(), { signal }),
  dispatchQueue: (api: Reader, params: { model_id?: string; ready_only?: boolean }, signal?: Signal) =>
    api.get<DispatchQueue>(paths.dispatchQueue(params), { signal }),
  toolkitSearch: (api: Reader, params: ToolkitSearchParams, signal?: Signal) =>
    api.get<ToolkitSearchResponse>(paths.toolkitSearch(params), { signal }),
  clientBundle: (api: Reader, signal?: Signal) => api.get<ClientBundleManifest>(paths.clientBundle(), { signal }),

  /* account */
  meAgents: (api: Reader, signal?: Signal) => api.get<AgentsReport>(paths.meAgents(), { signal }),
  meAgentsActivity: (api: Reader, signal?: Signal) =>
    api.get<AgentsActivityReport>(paths.meAgentsActivity(), { signal }),

  /* tasks & workbench */
  tasks: (api: Reader, signal?: Signal) => api.get<TaskListItem[]>(paths.tasks(), { signal }),
  task: (api: Reader, taskId: string, signal?: Signal) => api.get<TaskDetail>(paths.task(taskId), { signal }),
  taskSummary: (api: Reader, taskId: string, signal?: Signal) =>
    api.get<TaskDetail>(withQuery(paths.task(taskId), { include_proofs: 0 }), { signal }),
  taskMerged: (api: Reader, taskId: string, signal?: Signal) =>
    api.get<MergedProof>(paths.taskMerged(taskId), { signal }),
  taskCredits: (api: Reader, taskId: string, signal?: Signal) =>
    api.get<TaskCredits>(paths.taskCredits(taskId), { signal }),
  taskVerifications: (api: Reader, taskId: string, signal?: Signal) =>
    api.get<TaskVerifications>(paths.taskVerifications(taskId), { signal }),
  taskNotes: (api: Reader, taskId: string, signal?: Signal) =>
    api.get<TaskNotesResponse>(paths.taskNotes(taskId), { signal }),
  taskExplorations: (
    api: Reader,
    taskId: string,
    params: { work_id?: string | number; since_id?: number; limit?: number },
    signal?: Signal,
  ) => api.get<ExplorationFeed>(paths.taskExplorations(taskId, params), { signal }),

  /* result patrol (#642 slice 3) */
  patrolCandidates: (
    api: Reader,
    params: { review_state?: string; status_class?: string; limit?: number },
    signal?: Signal,
  ) => api.get<PatrolCandidate[]>(paths.patrolCandidates(params), { signal }),
  patrolDigest: (api: Reader, signal?: Signal) =>
    api.get<PatrolDigest>(paths.patrolDigest(), { signal }),

  /* admin console */
  adminOverview: (api: Reader, signal?: Signal) => api.get<AdminOverview>(paths.adminOverview(), { signal }),
  invites: (api: Reader, signal?: Signal) => api.get<InviteRecord[]>(paths.adminInvites(), { signal }),
  tokens: (api: Reader, signal?: Signal) => api.get<TokenRecord[]>(paths.adminTokens(), { signal }),
  adminSettings: (api: Reader, signal?: Signal) => api.get<AdminSettingsResponse>(paths.adminSettings(), { signal }),
  healthEvents: (api: Reader, after?: number, signal?: Signal) =>
    api.get<HealthEventsResponse>(paths.adminHealthEvents(after), { signal }),
  goldbachPlan: (api: Reader, signal?: Signal) => api.get<GoldbachPlan>(paths.adminGoldbach(), { signal }),
  goldbachGap: (api: Reader, gap: string, submitFormat?: 'source' | 'kproof', signal?: Signal) =>
    api.get<GoldbachGap>(paths.adminGoldbachGap(gap, submitFormat), { signal }),
  goldbachCatalogue: (api: Reader, signal?: Signal) =>
    api.get<GoldbachCatalogue>(paths.adminGoldbachCatalogue(), { signal }),
};

let mcpRequestId = 0;

export const commands = {
  /* account (POST /auth/github/account accepts four command bodies) */
  githubAccount: (api: Writer, signal?: Signal) =>
    api.post<GithubAccount>(paths.githubAccount(), {}, { signal }),
  githubAccountCommand: (api: Writer, body: GithubAccountCommand) =>
    api.post<GithubAccount>(paths.githubAccount(), body),
  bindLegacyToken: (api: Writer, token: string) => commands.githubAccountCommand(api, { token }),
  joinGithub: (api: Writer, body: { code: string; member_id: string; roles: string[] }) =>
    api.post<unknown>(paths.githubJoin(), body),
  joinWithInvite: (api: Writer, body: { code: string; member_id: string; roles: string[] }) =>
    commands.githubAccountCommand(api, body),
  revokeDevice: (api: Writer, deviceId: string | number) =>
    commands.githubAccountCommand(api, { revoke_device: deviceId }),
  logoutGithub: (api: Writer) => api.post<unknown>(paths.githubLogout(), {}),
  setAgents: (api: Writer, body: SetAgentsBody) => api.post<AgentsReport>(paths.meAgents(), body),
  revokeAgentAccess: (api: Writer, body: RevokeAgentBody) => api.post<AgentsReport>(paths.meAgentsRevoke(), body),
  redeemInvite: (api: Writer, body: RedeemInviteBody) => api.post<RedeemResponse>(paths.invitesRedeem(), body),

  /* tasks & workbench */
  createTask: (api: Writer, body: CreateTaskBody) => api.post<TaskDetail>(paths.tasks(), body),
  postNote: (api: Writer, taskId: string, body: PostNoteBody) =>
    api.post<PostNoteResult>(paths.taskNotes(taskId), body),
  nodeCommand: <A extends NodeAction>(api: Writer, taskId: string, nodeId: string, action: A, body: NodeActionBodies[A]) =>
    api.post<NodeActionResults[A]>(paths.taskNodeAction(taskId, nodeId, action), body),
  reviewProposal: (api: Writer, taskId: string, proposalId: string, body: ProposalReviewBody) =>
    api.post<ProposalReviewResult>(paths.taskProposalReview(taskId, proposalId), body),
  updatePolicy: (api: Writer, taskId: string, body: TaskPolicyBody) =>
    api.post<TaskPolicyResult>(paths.taskPolicy(taskId), body),

  /* result patrol (#642 slice 3) */
  patrolReview: (api: Writer, body: PatrolReviewBody) =>
    api.post<PatrolReviewResponse>(paths.patrolReview(), body),
  patrolRun: (api: Writer) => api.post<PatrolRunReport>(paths.patrolRun(), {}),
  /** MCP over HTTP (`tools/call`), e.g. `verify_draft`, `set_node_dispatch`. */
  callMcpTool: (api: Writer, name: string, args: Json, signal?: Signal) =>
    api.post<McpCallResponse>(
      paths.mcp(),
      { jsonrpc: '2.0', id: ++mcpRequestId, method: 'tools/call', params: { name, arguments: args } },
      { signal },
    ),

  /* admin console */
  setMaintenance: (api: Writer, enabled: boolean) => api.post<MaintenanceState>(paths.adminMaintenance(), { enabled }),
  reloadConfiguration: (api: Writer) => api.post<CommandResult>(paths.adminReload(), {}),
  createInvite: (api: Writer, body: CreateInviteBody) => api.post<CreateInviteResult>(paths.adminInvites(), body),
  revokeInvite: (api: Writer, inviteId: string) => api.post<CommandResult>(paths.adminInviteRevoke(inviteId), {}),
  revokeToken: (api: Writer, tokenId: string) => api.post<TokenRecord>(paths.adminTokenRevoke(tokenId), {}),
  setTokenTrust: (api: Writer, tokenId: string, trusted: boolean) =>
    api.post<TokenRecord>(paths.adminTokenTrust(tokenId), { trusted }),
  publishNotice: (api: Writer, body: PublishNoticeBody) => api.post<PublishedNotice>(paths.adminNotices(), body),
  revokeNotice: (api: Writer, noticeId: number) =>
    api.post<{ revoked: number }>(paths.adminNoticesRevoke(), { notice_id: noticeId }),
  updateSetting: (api: Writer, body: UpdateSettingBody) => api.post<CommandResult>(paths.adminSettings(), body),
  cooldownWorker: (api: Writer, body: CooldownBody) => api.post<HealthEvent>(paths.adminVerifierCooldown(), body),
  promoteGithubVerifier: (api: Writer, body: { github_id: number; member_id: string; expected_roles: string[] }) =>
    api.post<{ promoted_devices: number }>(paths.adminGithubPromotion(), body),
  githubAdmin: (api: Writer, body: GithubAdminBody) => api.post<CommandResult>(paths.adminGithub(), body),
  adoptCandidate: (api: Writer, workId: string | number, candidateId: number) =>
    api.post<AdoptCandidateResult>(paths.adminAdoptCandidate(workId, candidateId), {}),
  createCatalogueTask: (api: Writer, body: CreateTaskBody) =>
    api.post<TaskDetail>(paths.adminGoldbachCatalogue(), body),
  updateCataloguePolicy: (api: Writer, taskId: string, body: CataloguePolicyBody) =>
    api.post<TaskPolicyResult>(paths.adminGoldbachCataloguePolicy(taskId), body),
};

/** The first text block of an MCP tool reply, parsed as JSON when possible.
 *  Throws on JSON-RPC errors and on tool results flagged `isError`. */
export function mcpToolResult<T = unknown>(response: McpCallResponse): T | string | null {
  if (response.error) throw new Error(response.error.message || 'MCP 调用失败');
  const text = response.result?.content?.find((block) => block.type === 'text')?.text;
  if (response.result?.isError) throw new Error(text || 'MCP 工具返回错误');
  if (text === undefined) return (response.result?.structuredContent as T | undefined) ?? null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text;
  }
}
