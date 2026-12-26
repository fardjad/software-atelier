export {
  type BuildClientOptions,
  buildClient,
} from "../scripts/build-client.ts";
export { AtelierService } from "./application/atelier-service.ts";
export { PlaybookRegistry } from "./application/playbook-registry.ts";
export type { DiagramSyntaxValidator } from "./application/ports/diagram-validator.ts";
export type { EventBus, LiveEvent } from "./application/ports/event-bus.ts";
export type {
  WorkspaceRepository,
  WorkspaceSnapshot,
} from "./application/ports/workspace-repository.ts";
export { type RunCliOptions, runCli } from "./cli.ts";
export {
  resolveDocsDir,
  scanDocsExplorer,
} from "./infrastructure/docs/filesystem-docs-scanner.ts";
export { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
export {
  type DiscoveredWorkspaceExtension,
  type DiscoveredWorkspaceExtensions,
  discoverWorkspaceExtensions,
  type LoadedWorkspaceExtension,
  loadWorkspaceExtensions,
  mountNamespacedExtensionRoutes,
  type PlaybookServerContext,
  registerExtensionPlaybooks,
  registerWorkspaceServerExtensions,
  validateExtensionNamespace,
  type WorkspaceServerExtension,
  type WorkspaceServerExtensionContext,
} from "./infrastructure/extensions/workspace-extensions.ts";
export { FilesystemWorkspaceRepository } from "./infrastructure/persistence/filesystem-workspace-repository.ts";
export { MermaidDiagramValidator } from "./infrastructure/validation/mermaid-diagram-validator.ts";
export {
  createAtelierApp,
  createAtelierAppWithExtensions,
  type ServerOptions,
  startAtelierServer,
} from "./infrastructure/web/server.ts";
export * from "./model/index.ts";
export * from "./playbooks/index.ts";
