// 🏥 Programs a doctor can be shown in (patients of that program see them).
// A doctor with no list saved (added before this existed) shows in all.
export const DOCTOR_PROGRAMS = [
  { id: "zealtho", label: "Zealtho" },
  { id: "yogat20", label: "Yoga T20" },
  { id: "diabmukt", label: "Diabmukt" },
  { id: "mommyfit", label: "MommyFit" },
  { id: "slimfitter", label: "Slimfitter" },
];
export const ALL_PROGRAM_IDS = DOCTOR_PROGRAMS.map((p) => p.id);

// programs a doctor appears in (empty / missing → all)
export const doctorProgramIds = (doctor) =>
  Array.isArray(doctor?.programs) && doctor.programs.length
    ? ALL_PROGRAM_IDS.filter((p) => doctor.programs.includes(p))
    : [...ALL_PROGRAM_IDS];
