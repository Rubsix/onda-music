package app.onda.music;

/**
 * Colas que se escuchan enteras, en orden y una sola vez (los turnos de la Ruleta de géneros del
 * Laboratorio): ignoran repetir y aleatorio sin cambiar la preferencia del usuario, que vuelve con
 * la siguiente cola. Así el turno termina aunque la app esté en segundo plano.
 */
final class QueueModes {
    private QueueModes() {}

    static boolean fixedOrderContext(String context) { return context != null && context.startsWith("lab:genre"); }
}
