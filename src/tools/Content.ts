export type Content =
    | { type: "text"; text: string }
    | { type: "image"; data: string; mimeType: string; /** Pixels shown, for the token estimate. */ width?: number; height?: number }
    | { type: "document"; data: string; mimeType: "application/pdf"; fileName: string; extractedText?: string; path?: string }
    | { type: "image_ref"; attachmentId: string; fileName: string; mimeType: string; size: number; width?: number; height?: number; /** "described": the model gets images.describe instead of the image itself; "file": it could not be decoded, the model gets only its path; "shown": an image a tool returned (attachments.keepToolImages), the stored file is sent exactly as it is. No mark: a ref from before 2026-12-24, sent whole. */ view?: "described" | "file" | "shown" }
    | { type: "document_ref"; attachmentId: string; fileName: string; mimeType: string; size: number };
