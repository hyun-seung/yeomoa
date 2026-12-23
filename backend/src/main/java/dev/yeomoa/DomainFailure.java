package dev.yeomoa;

final class DomainFailure extends RuntimeException {
    final int status;
    final String code;

    DomainFailure(int status, String code, String message) {
        super(message, null, false, false);
        this.status = status;
        this.code = code;
    }

    static DomainFailure notFound() {
        return new DomainFailure(404, "NOT_FOUND", "항목을 찾을 수 없거나 접근할 수 없어요.");
    }

    static DomainFailure expired() {
        return new DomainFailure(401, "AUTH_EXPIRED", "로그인이 필요하거나 세션이 만료되었어요.");
    }

    static DomainFailure deleted() {
        return new DomainFailure(410, "FILE_DELETED", "이 자료는 삭제되었어요. 다시 업로드해도 복구되지 않아요.");
    }

    static DomainFailure storageFull() {
        return new DomainFailure(507, "STORAGE_FULL", "저장 공간이 부족해요.");
    }

    static DomainFailure uploadInterrupted() {
        return new DomainFailure(400, "UPLOAD_INTERRUPTED", "전송이 중단되었어요. 같은 파일로 다시 시도해 주세요.");
    }

    static DomainFailure uploadTimeout() {
        return new DomainFailure(408, "UPLOAD_TIMEOUT", "전송 시간이 초과되었어요. 같은 파일로 다시 시도해 주세요.");
    }

    static DomainFailure internal() {
        return new DomainFailure(500, "INTERNAL", "저장소 처리 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.");
    }
}
