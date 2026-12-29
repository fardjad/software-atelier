import { useState } from "react";
import {
  type BlockRenderProps,
  HoverTip,
  type PlaceholderRenderProps,
  type PlaybookClient,
} from "software-atelier/client";
import { pageArtifactId } from "software-atelier/model";

function Status({ page }: BlockRenderProps) {
  return (
    <p className="tracking-widest">Status of {pageArtifactId(page.slug)}</p>
  );
}

function Reviewer({ id }: PlaceholderRenderProps) {
  const [name] = useState(id);
  return (
    <HoverTip heading="Reviewer" body="Reads the change">
      <b>Reviewer {name}</b>
    </HoverTip>
  );
}

const extension: PlaybookClient = {
  blocks: { "review-status": Status },
  placeholders: { reviewer: Reviewer },
  sidebarViews: [
    {
      id: "reviewers",
      label: "All reviewers",
      collection: "reviewers",
      render: ({ records }) => <p>{records.length} reviewers</p>,
    },
  ],
  views: {
    initiativeHome: ({ snapshot }) => (
      <p>Overview of {snapshot.initiative.title}</p>
    ),
    phaseCover: ({ phase, pages }) => (
      <p>
        Cover of {phase.label} with {pages.length} pages
      </p>
    ),
    impactView: ({ report }) => (
      <p>{report.numbers.doneSignalsTotal} finished signals</p>
    ),
    formatSignalLabel: () => "Checking a review",
  },
};

export default extension;
