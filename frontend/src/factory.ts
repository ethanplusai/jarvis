type Run = {
  id: string;
  status: string;
  prompt?: string;
  project_name?: string;
};

const focusTitle = document.getElementById("focus-title")!;
const focusDetail = document.getElementById("focus-detail")!;
const activity = document.getElementById("activity")!;
const jobs = document.getElementById("jobs")!;
const link = document.getElementById("link")!;

function time() {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function addActivity(text: string) {
  const item = document.createElement("li");
  const stamp = document.createElement("time");
  stamp.textContent = time();
  item.append(stamp, document.createTextNode(text));
  activity.prepend(item);
  while (activity.children.length > 60) activity.lastElementChild?.remove();
}

async function refresh() {
  try {
    const response = await fetch("/api/runs?limit=20");
    if (!response.ok) throw new Error(`runs ${response.status}`);
    const payload = await response.json();
    const runs: Run[] = payload.runs ?? payload ?? [];
    link.textContent = "LOCAL LINK • LIVE";

    const active = runs.find((run) => ["queued", "running"].includes(run.status));
    if (active) {
      focusTitle.textContent = active.project_name || "Active JARVIS run";
      focusDetail.textContent = active.prompt || "JARVIS is working.";
    } else {
      focusTitle.textContent = "Standing by";
      focusDetail.textContent = "No active run. JARVIS is ready for the next approved task.";
    }

    jobs.replaceChildren();
    runs.slice(0, 8).forEach((run) => {
      const row = document.createElement("div");
      row.className = `job ${["queued", "running"].includes(run.status) ? "active" : run.status === "succeeded" ? "done" : run.status === "failed" || run.status === "timed_out" ? "failed" : ""}`;
      const dot = document.createElement("i");
      const name = document.createElement("span");
      name.className = "job-name";
      name.textContent = run.project_name || run.prompt || run.id;
      const state = document.createElement("span");
      state.className = "job-state";
      state.textContent = run.status;
      row.append(dot, name, state);
      jobs.append(row);
    });
  } catch (error) {
    link.textContent = "LOCAL LINK • OFFLINE";
    focusDetail.textContent = error instanceof Error ? error.message : "Unable to reach JARVIS.";
  }
}

addActivity("Live factory monitor opened.");
refresh();
setInterval(refresh, 3000);
