import { login, workspace } from "./actions";
import { roles } from "./domain";
import Dashboard from "./dashboard";
export default async function Page() {
  const data = await workspace();
  if (data)
    return (
      <Dashboard
        {...data}
        assistant={process.env.DISABLE_ASSISTANT !== "true"}
      />
    );
  return (
    <main className="grid min-h-screen place-items-center p-5">
      <form action={login} className="panel grid gap-5 w-full max-w-md">
        <strong>◈ WorkSphere</strong>
        <h1>Explore the workspace</h1>
        {process.env.WORKSPHERE_DEMO === "true" ? (
          <>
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
          </>
        ) : (
          <p>Demo disabled. See README for local setup.</p>
        )}
      </form>
    </main>
  );
}
