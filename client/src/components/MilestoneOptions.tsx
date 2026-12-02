import type { GoalWithMilestones, MilestoneWithProgress, Project } from '@solo-sprints/shared';
import { useI18n } from '../i18n/index.js';

interface Props {
  projects: Project[];
  goals: GoalWithMilestones[];
  milestones: MilestoneWithProgress[];
}

export function MilestoneOptions({ projects, goals, milestones }: Props) {
  const { t } = useI18n();

  return (
    <>
      {projects.map((p) => {
        const pMs = milestones.filter((m) => m.projectId === p.id);
        if (pMs.length === 0) return null;
        const parentGoal = p.goalId ? goals.find((g) => g.id === p.goalId) : undefined;
        const label = parentGoal
          ? `${t.projectsGoals.projectPrefix}: ${p.name} (${parentGoal.title})`
          : `${t.projectsGoals.projectPrefix}: ${p.name}`;
        return (
          <optgroup key={`proj-${p.id}`} label={label}>
            {pMs.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </optgroup>
        );
      })}
      {goals.map((g) => {
        const gMs = milestones.filter((m) => m.goalId === g.id && !m.projectId);
        if (gMs.length === 0) return null;
        return (
          <optgroup key={`goal-${g.id}`} label={`${t.projectsGoals.goalPrefix}: ${g.title}`}>
            {gMs.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </optgroup>
        );
      })}
    </>
  );
}
