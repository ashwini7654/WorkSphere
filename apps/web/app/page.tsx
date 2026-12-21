import { login, workspace } from "./actions";
import { roles } from "./domain";
import Dashboard from "./dashboard";
import AuthPanel from "./auth-panel";
import ConnectedWorkspace from "./connected-workspace";
import { loadConnectedWorkspace } from "./workspace-actions";

export default async function Page() {
  const assistantEnabled = process.env.DISABLE_ASSISTANT !== "true";
  const connected = await loadConnectedWorkspace();
  if (connected) {
    return (
      <ConnectedWorkspace
        data={connected}
        assistantEnabled={assistantEnabled}
      />
    );
  }

  const data = await workspace();
  if (data) return <Dashboard {...data} assistant={assistantEnabled} />;

  return (
    <main className="grid min-h-screen place-items-center p-5 gap-5 content-center">
      <div className="text-center">
        <strong>◈ WorkSphere</strong>
        <h1>Explore the workspace</h1>
      </div>

      <AuthPanel />

      {process.env.WORKSPHERE_DEMO === "true" && (
        <form action={login} className="panel grid gap-4 w-full max-w-md">
          <h2>Local demo mode</h2>
          <label>
            Demo role
            <select name="role" defaultValue={roles[2]}>
              {roles.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <button className="primary">Enter demo →</button>
          <p>Sample data only. Changes last for this session.</p>
        </form>
      )}
    </main>
  );
}
