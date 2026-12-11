import "./styles.css";
import { createRoot } from "react-dom/client";
import App from "./App";

const root = document.getElementById("root");
if (!root) throw new Error("缺少 #root。");
createRoot(root).render(<App />);
