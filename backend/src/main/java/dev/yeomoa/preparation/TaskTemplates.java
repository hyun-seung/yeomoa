package dev.yeomoa.preparation;

import java.util.List;
import java.util.Optional;

public final class TaskTemplates {
    private TaskTemplates() {}

    public record Item(String name, int daysBefore) {}
    public record Template(String id, String title, List<Item> items) {}

    private static final Item STAY = new Item("숙소 예약하기", 14);
    private static final Item CHARGER = new Item("충전기 챙기기", 1);
    private static final Item MEDICINE = new Item("상비약 챙기기", 1);
    private static final Item WEATHER = new Item("날씨에 맞춰 옷 준비하기", 2);

    private static final List<Template> CATALOG = List.of(
        new Template("domestic", "국내여행", List.of(
            new Item("교통편 예매하기", 14), STAY, new Item("맛집·체험 예약하기", 7),
            new Item("주차·대중교통 확인하기", 3), WEATHER, new Item("신분증 챙기기", 1),
            CHARGER, MEDICINE, new Item("집 나서기 전 전원·창문 확인하기", 0))),
        new Template("abroad", "해외여행", List.of(
            new Item("여권 유효기간 확인하기", 45), new Item("비자·입국 요건 확인하기", 45),
            new Item("항공권 예매하기", 30), STAY, new Item("여행자 보험 가입하기", 7),
            new Item("환전·해외 결제 카드 준비하기", 5), new Item("로밍·eSIM 준비하기", 3),
            WEATHER, new Item("멀티 어댑터 챙기기", 1), CHARGER, MEDICINE, new Item("여권 챙기기", 0))),
        new Template("business", "출장", List.of(
            new Item("출장 승인 받기", 14), new Item("교통편 예매하기", 14), STAY,
            new Item("미팅 장소·시간 확인하기", 3), new Item("발표 자료 준비하기", 2),
            new Item("경비 증빙 방법 확인하기", 2), new Item("노트북·연결 케이블 챙기기", 1),
            CHARGER, new Item("명함·사원증 챙기기", 1)))
    );

    public static List<Template> catalog() {
        return CATALOG;
    }

    // Preserve catalog order and reject unknown or duplicate names as one invalid selection.
    public static Optional<List<Item>> select(Object id, Object names) {
        if (!(names instanceof List<?> requested) || requested.isEmpty()) return Optional.empty();
        return CATALOG.stream().filter(template -> template.id().equals(id)).findFirst()
            .filter(template -> requested.size() <= template.items().size())
            .map(template -> template.items().stream().filter(item -> requested.contains(item.name())).toList())
            .filter(items -> items.size() == requested.size());
    }
}
