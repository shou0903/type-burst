import React from "react";
import { createRoot } from "react-dom/client";
// 共通のCSSを先に読み込み、各画面のCSS(AppRoot 以下で読み込む)が後から上書きできるようにする
import "./styles.css";
import "./experience.css";
import "./f-base.css";
import { AppRoot } from "./AppRoot";

const container = document.getElementById("root");
if (!container) throw new Error("#root が見つかりません");

createRoot(container).render(
  <React.StrictMode>
    <AppRoot />
  </React.StrictMode>,
);
