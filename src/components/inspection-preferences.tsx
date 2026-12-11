import { useId } from "react";
import { INSPECTION_DAYS, INSPECTION_TIMES } from "@/lib/contact-check";

export default function InspectionPreferences({ labelClass, inputClass }: { labelClass: string; inputClass: string }) {
  const id = useId();
  return (
    <div className="grid grid-cols-2 items-end gap-3">
      <div>
        <label htmlFor={id + "-time"} className={labelClass}>Best time for the inspection (optional)</label>
        <select id={id + "-time"} name="best_time" defaultValue="" className={inputClass}>
          <option value="">Choose one</option>
          {INSPECTION_TIMES.map((time) => <option key={time}>{time}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor={id + "-day"} className={labelClass}>Best day (optional)</label>
        <select id={id + "-day"} name="best_day" defaultValue="" className={inputClass}>
          <option value="">Choose one</option>
          {INSPECTION_DAYS.map((day) => <option key={day}>{day}</option>)}
        </select>
      </div>
    </div>
  );
}
