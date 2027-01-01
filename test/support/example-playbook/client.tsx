import { mayDo, type PlaybookClient } from "software-atelier/client";

const client: PlaybookClient = {
  views: {
    // The overview of an initiative.
    initiativeHome: ({ snapshot, onOpenPhase }) => (
      <div className="mx-auto max-w-4xl space-y-3">
        <h1 className="text-xl font-bold">{snapshot.initiative.title}</h1>
        {snapshot.playbook.phases.map((phase) => (
          <button
            key={phase.id}
            type="button"
            className="at-surface block w-full border p-4 text-left"
            onClick={() => onOpenPhase(phase.id)}
          >
            <b>{phase.label}</b>
            <p className="at-text-support text-sm">{phase.cover.goal}</p>
          </button>
        ))}
      </div>
    ),

    // The cover of a phase.
    phaseCover: ({ phase, pages, onOpenPage, onNewPage }) => (
      <div className="mx-auto max-w-4xl space-y-3">
        <h1 className="text-xl font-bold">{phase.label}</h1>
        <p className="text-sm">{phase.cover.instructions}</p>
        {pages.length === 0 && <p>There are no topics yet.</p>}
        {pages.map((page) => (
          <button
            key={page.slug}
            type="button"
            className="at-surface block w-full border p-4 text-left"
            onClick={() => onOpenPage(page.slug)}
          >
            <b>{page.title}</b>
            <p className="at-text-support text-sm">{page.summary}</p>
          </button>
        ))}
        {mayDo("write") && (
          <button
            type="button"
            className="at-btn-primary px-3 py-1.5 text-xs"
            onClick={onNewPage}
          >
            New page
          </button>
        )}
      </div>
    ),
  },
};

export default client;
