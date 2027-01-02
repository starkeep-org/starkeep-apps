import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ApiContext, App, NotLoaded } from "./App";
import "./app.css";
import { openPage } from "./page";

const root = createRoot(document.getElementById("root")!);
openPage().then(
  ({ api }) =>
    root.render(
      <StrictMode>
        <ApiContext value={api}>
          <App />
        </ApiContext>
      </StrictMode>,
    ),
  () => root.render(<NotLoaded text="Your teams did not load. Starkeep did not answer." />),
);
