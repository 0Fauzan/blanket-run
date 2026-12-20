import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.jsx";
import Admin from "./Admin.jsx";
import DemoNotice from "./DemoNotice.jsx";

function Root() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  if (hash === "#admin") {
    return (
      <>
        <div className="admin-banner">Admin mode. Changes here are live for everyone.</div>
        <Admin />
      </>
    );
  }

  return (
    <>
      <div className="demo-bar">
        Demo with sample data. <a href="#about">Known limits</a>
      </div>
      <App />
      <DemoNotice />
    </>
  );
}

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Root />
  </StrictMode>
);
