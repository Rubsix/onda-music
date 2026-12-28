package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class NativeYoutubeVisitorTest {
    @Test public void leeLaIdentidadDeLaRespuestaDeVisitorId() {
        String body = "{\"responseContext\":{\"visitorData\":\"CgtBYmNEZWZHaElqaw%3D%3D\",\"serviceTrackingParams\":[]}}";
        assertEquals("CgtBYmNEZWZHaElqaw%3D%3D", NativeYoutube.visitorDataFrom(body));
        assertEquals("CgtA", NativeYoutube.visitorDataFrom("{\"visitorData\" : \"CgtA\"}"));
    }

    @Test public void sinIdentidadDevuelveNull() {
        assertNull(NativeYoutube.visitorDataFrom(null));
        assertNull(NativeYoutube.visitorDataFrom("{\"responseContext\":{}}"));
        assertNull(NativeYoutube.visitorData(null));
    }
}
