"use client";

import { useEffect, useState } from "react";
import AppIcon from "@/app/app-icon";
import { GUIDE_TASKS, type GuideTask } from "@/app/help/guide-tasks";
import { startTask } from "@/app/help/guide-events";

/** Zadania z ekranów, które są w planie firmy. Kłódki w menu są jedynym miejscem, z którego to wiemy w przeglądarce. */
export function useGuideTasks(first?: string) {
  const [tasks, setTasks] = useState<GuideTask[]>(GUIDE_TASKS);
  useEffect(() => {
    const locked = new Set([...document.querySelectorAll(".nav-locked[href]")].map(node => node.getAttribute("href")));
    const open = GUIDE_TASKS.filter(task => (task.needs || [task.path]).some(path => !locked.has(path)));
    setTasks(first ? [...open.filter(task => task.path === first), ...open.filter(task => task.path !== first)] : open);
  }, [first]);
  return tasks;
}

/** Lista „Co chcesz zrobić?”. Kliknięcie otwiera właściwy ekran i pokazuje, gdzie kliknąć. */
export default function TaskList({ first, limit, onStart }: { first?: string; limit?: number; onStart?: () => void }) {
  const tasks = useGuideTasks(first);
  return <ul className="guide-tasks">{tasks.slice(0, limit).map(task => <li key={task.key}>
    <button type="button" onClick={() => { onStart?.(); startTask(task.key); }}>
      <AppIcon name={task.icon} size={18} /><span><strong>{task.title}</strong><small>{task.hint}</small></span><AppIcon name="arrow-right-01" size={15} />
    </button>
  </li>)}</ul>;
}
