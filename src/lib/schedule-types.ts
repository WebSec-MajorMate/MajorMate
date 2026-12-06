export type CalendarStudy = { id: string; title: string; canManage: boolean };
export type CalendarEvent = {
  id: string; studyId: string; studyTitle: string; title: string;
  description: string; location: string; start: string; end: string; canManage: boolean;
};
