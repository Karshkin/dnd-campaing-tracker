import React from "react";
import ReactDOM from "react-dom/client";
import './i18n';
import App from "./App";
import "./styles.css";
import "./editorial.css";
import "./design-system.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
