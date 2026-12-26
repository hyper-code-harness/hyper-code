export type Song = {
  id: string;
  title: string;
  status: string;
  done: boolean;
  failed: boolean;
  seconds: number | null;
  style: string;
  model: string;
  createdAt: string;
  url: string;
  error: string | null;
};
