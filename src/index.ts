export type { DiagramSyntaxValidator } from "./application/extending/index.ts";
export { PlaybookRegistry } from "./application/extending/index.ts";
export { type RunCliOptions, runCli } from "./cli.ts";
export {
  type BuildClientOptions,
  buildClient,
} from "./infrastructure/adapters/build-client.ts";
export {
  resolveDocsDir,
  scanDocsExplorer,
} from "./infrastructure/adapters/docs/filesystem-docs-scanner.ts";
export type {
  EventBus,
  LiveEvent,
} from "./infrastructure/adapters/events/event-bus.ts";
export { InMemoryEventBus } from "./infrastructure/adapters/events/in-memory-event-bus.ts";
export {
  type DiscoveredWorkspaceExtension,
  type DiscoveredWorkspaceExtensions,
  discoverWorkspaceExtensions,
  type LoadedWorkspaceExtension,
  loadWorkspaceExtensions,
  type PlaybookServerContext,
  registerExtensionPlaybooks,
  type WorkspaceServerExtension,
} from "./infrastructure/adapters/extensions/workspace-extensions.ts";
export { FilesystemRepository } from "./infrastructure/adapters/persistence/filesystem-repository.ts";
export { MermaidDiagramValidator } from "./infrastructure/adapters/validation/mermaid-diagram-validator.ts";
export {
  type AtelierOptions,
  createAtelier,
} from "./infrastructure/shared/atelier.ts";
export type {
  AtelierChanges,
  AtelierEvents,
  AtelierRepository,
} from "./infrastructure/shared/atelier-adapters.ts";
export { mountContributorRoutes } from "./infrastructure/web-server/contributor-routes.ts";
export {
  createAtelierApp,
  createAtelierAppWithExtensions,
  type ServerOptions,
  startAtelierServer,
} from "./infrastructure/web-server/server.ts";
export * from "./model/index.ts";
export * from "./playbooks/index.ts";
