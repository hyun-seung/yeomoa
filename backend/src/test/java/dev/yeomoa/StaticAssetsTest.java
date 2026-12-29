package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.*;

@YeomoaIntegration
class StaticAssetsTest extends ApiTestSupport {
    @Test void illustratedUiServesOnlyExactPublicWebpWithGetHeadAndSecurityHeaders() throws Exception {
        Client c=new Client();
        for(String name:List.of("tokyo","sky","places")) {
            String path="/"+name+".webp";
            byte[] expected=new org.springframework.core.io.ClassPathResource("static"+path).getContentAsByteArray();
            Result get=c.get(path),head=c.call("HEAD",path,null,null,Map.of());
            assertEquals(200,get.status());assertEquals(200,head.status());
            assertArrayEquals(expected,get.bytes());assertEquals(0,head.bytes().length);
            for(Result response:List.of(get,head)) {
                assertEquals("image/webp",response.headers().firstValue("content-type").orElse(""));
                assertEquals(Integer.toString(expected.length),response.headers().firstValue("content-length").orElse(""));
                assertEquals("nosniff",response.headers().firstValue("x-content-type-options").orElse(""));
                assertTrue(response.headers().firstValue("content-security-policy").orElse("").contains("default-src 'self'"));
            }
            assertEquals(404,c.write("POST",path,Map.of()).status());
        }
        for(String path:List.of("/preview/v3/tokyo.webp","/public/tokyo.webp","/unknown.webp","/tokyo.webp/extra","/sky.webp.bak","/docs/operations.md"))assertEquals(404,c.get(path).status());
    }
    @Test void presentationAndOtherPublicAssetsKeepExactBytesMimeAndHeadAndRejectUnlistedPaths() throws Exception {
        Client c=new Client();
        Map<String,String> types=new LinkedHashMap<>(Map.of("/presentation.js","text/javascript;charset=utf-8",
            "/app.js","text/javascript;charset=utf-8","/maps.js","text/javascript;charset=utf-8",
            "/offline.js","text/javascript;charset=utf-8","/sw.js","text/javascript;charset=utf-8",
            "/app.css","text/css;charset=utf-8","/assets/brand/yeomoa-icon.png","image/png"));
        for (String path : List.of("/auth.js", "/place-view.js", "/trip-view.js", "/trip-forms.js", "/conflicts.js", "/permissions.js", "/app-shell.js", "/trip-screens.js", "/trip-list.js", "/account.js", "/navigation.js", "/session.js", "/reminders.js", "/preparation.js", "/pending.js", "/itinerary.js", "/places.js", "/home.js", "/travel.js", "/dialogs.js", "/history.js", "/invitations.js", "/members.js", "/attachments.js", "/reservations.js")) types.put(path, "text/javascript;charset=utf-8");
        for (String path : List.of("/collaboration.css", "/planning.css", "/travel.css")) types.put(path, "text/css;charset=utf-8");
        for(var asset:types.entrySet()) {
            byte[] expected=new org.springframework.core.io.ClassPathResource("static"+asset.getKey()).getContentAsByteArray();
            Result get=c.get(asset.getKey()),head=c.call("HEAD",asset.getKey(),null,null,Map.of());
            assertArrayEquals(expected,get.bytes());assertEquals(0,head.bytes().length);
            for(Result response:List.of(get,head)) {
                assertEquals(200,response.status());
                assertEquals(asset.getValue(),response.headers().firstValue("content-type").orElseThrow());
                assertEquals(Integer.toString(expected.length),response.headers().firstValue("content-length").orElseThrow());
                assertEquals("no-store",response.headers().firstValue("cache-control").orElseThrow());
                assertEquals("nosniff",response.headers().firstValue("x-content-type-options").orElseThrow());
            }
        }
        for(String method:List.of("POST","PUT","PATCH","DELETE")) {
            Result rejected=c.write(method,"/presentation.js",Map.of());
            assertEquals(404,rejected.status());assertEquals("NOT_FOUND",rejected.item("error").get("code"));
        }
        for(String path:List.of("/public/presentation.js","/static/presentation.js","/preview/presentation.js",
                "/presentation.js/extra","/presentation.js.bak","/Presentation.js","/ApiController.java")) {
            Result rejected=c.get(path),head=c.call("HEAD",path,null,null,Map.of());
            assertEquals(404,rejected.status());assertEquals("NOT_FOUND",rejected.item("error").get("code"));
            assertEquals(404,head.status());assertEquals(0,head.bytes().length);
        }
    }
    @Test void documentsLoadPresentationBeforeAppAndPreserveOptionalNonceOnGetAndHead() throws Exception {
        Client c=new Client();
        for(String path:List.of("/","/index.html")) {
            Result get=c.get(path),head=c.call("HEAD",path,null,null,Map.of());
            String html=new String(get.bytes(),StandardCharsets.UTF_8);
            assertEquals(200,get.status());assertEquals(200,head.status());assertEquals(0,head.bytes().length);
            assertEquals("text/html;charset=utf-8",get.headers().firstValue("content-type").orElseThrow());
            assertEquals(Integer.toString(get.bytes().length),head.headers().firstValue("content-length").orElseThrow());
            assertFalse(html.contains("<!--maps-script-->"));assertFalse(html.contains("nonce="));
            assertTrue(html.contains("<script src=\"maps.js\" defer></script>"));
            String presentation="<script src=\"presentation.js\" defer></script>",app="<script src=\"app.js\" defer></script>";
            assertTrue(html.contains(presentation));assertTrue(html.contains(app));
            assertTrue(html.indexOf(presentation)<html.indexOf(app));
        }
        var settings=new WebConfiguration.MapsSettings(true,"synthetic_browser_value_only","0123456789abcdef",true,"https://example.com/terms","https://example.com/privacy");
        var filter=new WebConfiguration.Admission(auth,storage,settings);
        for(String path:List.of("/","/index.html")) {
            int renderedLength=0;
            for(String method:List.of("GET","HEAD")) {
                var request=new org.springframework.mock.web.MockHttpServletRequest(method,path);request.addHeader("Host","localhost");
                var response=new org.springframework.mock.web.MockHttpServletResponse();
                filter.doFilter(request,response,(input,output)->assets.serve(path,method,request,response));
                String nonce=(String)request.getAttribute("yeomoa.nonce");
                assertNotNull(nonce);assertFalse(nonce.isEmpty());
                assertTrue(response.getHeader("Content-Security-Policy").contains("'nonce-"+nonce+"'"));
                assertEquals("no-store",response.getHeader("Cache-Control"));
                assertEquals(org.springframework.http.MediaType.parseMediaType("text/html;charset=utf-8"),
                    org.springframework.http.MediaType.parseMediaType(response.getContentType()));
                if(method.equals("HEAD")) {
                    assertEquals(0,response.getContentAsByteArray().length);
                    assertEquals(renderedLength,response.getContentLengthLong());
                }
                else {
                    renderedLength=response.getContentAsByteArray().length;
                    assertEquals(renderedLength,response.getContentLengthLong());
                    String html=response.getContentAsString();
                    assertTrue(html.contains("<style nonce=\""+nonce+"\"></style>"));
                    List<String> scripts=new ArrayList<>();
                    var matcher=java.util.regex.Pattern.compile("<script nonce=\"([^\"]+)\" src=\"([^\"]+)\" defer></script>").matcher(html);
                    while(matcher.find()) {assertEquals(nonce,matcher.group(1));scripts.add(matcher.group(2));}
                    assertEquals(List.of("maps.js","presentation.js","reminders.js","preparation.js","pending.js","itinerary.js","places.js","home.js","travel.js","dialogs.js","history.js","invitations.js","members.js","attachments.js","reservations.js","offline.js","session.js","auth.js","navigation.js","account.js","trip-list.js","trip-screens.js","app-shell.js","place-view.js","trip-view.js","trip-forms.js","conflicts.js","permissions.js","app.js"),scripts);
                }
            }
        }
    }
    @Test void offlineReaderHasPrivateBlobSupportAndNoGoogleScript() throws Exception {
        Client c=new Client();Result get=c.get("/offline.html"),head=c.call("HEAD","/offline.html",null,null,Map.of());
        assertEquals(200,get.status());assertEquals(200,head.status());assertEquals(0,head.bytes().length);
        String html=new String(get.bytes(),StandardCharsets.UTF_8);
        assertTrue(html.contains("/offline.js"));assertFalse(html.contains("maps.js"));
        assertTrue(get.headers().firstValue("content-security-policy").orElseThrow().contains("img-src 'self' blob:"));
        assertTrue(get.headers().firstValue("content-security-policy").orElseThrow().contains("frame-src 'self' blob:"));
        assertEquals(404,c.write("POST","/offline.html",Map.of()).status());
        for(String path:List.of("/public/offline.js","/sw.js/extra","/offline.html.bak"))assertEquals(404,c.get(path).status());
    }
}
