import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ApiContext, App } from "./App";
import "./app.css";
import { openPage } from "./page";

const root = document.getElementById("root")!;
openPage().then(
  ({ api }) =>
    createRoot(root).render(
      <StrictMode>
        <ApiContext value={api}>
          <App />
        </ApiContext>
      </StrictMode>,
    ),
  () => (root.textContent = "Starkeep did not answer. Reload the page."),
);
