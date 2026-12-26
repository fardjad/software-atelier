import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import * as atelierClient from "../../../client.ts";
import * as atelierModel from "../../../model/index.ts";
import { App } from "./App.tsx";
import { nameInitiativeInRequests } from "./shown-initiative.ts";

Reflect.set(globalThis, "__ATELIER_RUNTIME__", {
  React,
  jsxRuntime,
  atelierClient,
  atelierModel,
});

nameInitiativeInRequests();

async function mount(): Promise<void> {
  const extensionsUrl = document.body?.dataset?.extensionsUrl;
  if (extensionsUrl) {
    // Dynamic URL from server/static HTML; cannot be statically imported.
    await import(extensionsUrl);
  }
  const rootEl = document.getElementById("root");
  if (rootEl) {
    createRoot(rootEl).render(<App />);
  }
}

void mount();
