import React from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";
import "../experience.css";
import "../f-base.css";
import { PortalApp } from "./PortalApp";

const container = document.getElementById("root");
if (!container) throw new Error("#root が見つかりません");

createRoot(container).render(
  <React.StrictMode>
    <PortalApp />
  </React.StrictMode>,
);
