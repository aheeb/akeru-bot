export interface LegalDocumentErrorProps {
  readonly title: string;
  readonly message: string;
  readonly retryLabel: string;
  readonly openExternallyLabel: string;
  readonly onRetry: () => void;
  readonly onOpenExternally: () => void;
}
