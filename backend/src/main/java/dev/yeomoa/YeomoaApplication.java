// Migration scaffold; implementation starts after independent technical design review.
package dev.yeomoa;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.WebApplicationType;
import org.springframework.context.ConfigurableApplicationContext;
import java.nio.file.Path;

@SpringBootApplication
public class YeomoaApplication {
    public static void main(String[] args) {
        String manifest=System.getenv("YEOMOA_IMPORT_MANIFEST");
        SpringApplication application=new SpringApplication(YeomoaApplication.class);
        if(manifest!=null) {
            application.setWebApplicationType(WebApplicationType.NONE);
            try(ConfigurableApplicationContext context=application.run(args)) {
                context.getBean(LegacyImport.class).run(Path.of(manifest));
            } catch(Exception e) {System.err.println("Offline import failed; private target retained for diagnosis.");System.exit(1);}
        } else application.run(args);
    }
}
