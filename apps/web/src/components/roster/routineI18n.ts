import {
  routineScheduleLabel,
  type RoutineAdapterSchedule,
  type RoutineTranslator,
} from "@akeru/client-runtime/routines";
import { useMemo } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useI18n } from "../../i18n";
import { getTimestampFormatOptions } from "../../timestampFormat";

/**
 * The translator routine labels format with. Clock times follow the Time format
 * setting, as every other time in the app does, instead of the language's default.
 */
export function useRoutineI18n(): RoutineTranslator {
  const { t, formatDate } = useI18n();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return useMemo(
    () => ({
      t,
      formatDate: (value, options) =>
        formatDate(
          value,
          options?.hour === undefined
            ? options
            : { ...options, ...getTimestampFormatOptions(timestampFormat, false) },
        ),
    }),
    [t, formatDate, timestampFormat],
  );
}

/**
 * A routine's schedule with its stored wall-clock time ("08:30") written the way
 * the rest of the app writes times, e.g. "Monday, Thursday at 8:30 AM (Europe/Paris)".
 */
export function routineScheduleText(
  schedule: RoutineAdapterSchedule,
  i18n: RoutineTranslator,
): string {
  const clock = (value: string) => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(value);
    return match
      ? i18n.formatDate(new Date(2026, 0, 1, Number(match[1]), Number(match[2])), {
          hour: "numeric",
          minute: "2-digit",
        })
      : value;
  };
  return routineScheduleLabel(
    {
      ...schedule,
      time: clock(schedule.time),
      ...(schedule.until ? { until: clock(schedule.until) } : {}),
    },
    i18n,
  );
}
