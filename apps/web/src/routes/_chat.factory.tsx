import { createFileRoute } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { FactoryPage } from "../components/factory/FactoryPage";
import { HerdrFactoryPage } from "../components/factory/HerdrFactoryPage";
import { Button } from "../components/ui/button";
import { isElectron } from "../env";

function FactoryWorkspace() {
  const gt = useGT();
  const [backend, setBackend] = useState<"herdr" | "t3">("herdr");
  if (!isElectron) return <FactoryPage />;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <nav className="flex shrink-0 gap-1 border-b px-3 py-2" aria-label={gt`Connection type`}>
        <Button
          size="sm"
          variant={backend === "herdr" ? "secondary" : "ghost"}
          aria-pressed={backend === "herdr"}
          onClick={() => setBackend("herdr")}
        >
          <T>Herdr Core</T>
        </Button>
        <Button
          size="sm"
          variant={backend === "t3" ? "secondary" : "ghost"}
          aria-pressed={backend === "t3"}
          onClick={() => setBackend("t3")}
        >
          <T>T3 Factory</T>
        </Button>
      </nav>
      {backend === "herdr" ? <HerdrFactoryPage /> : <FactoryPage />}
    </div>
  );
}
export const Route = createFileRoute("/_chat/factory")({ component: FactoryWorkspace });
