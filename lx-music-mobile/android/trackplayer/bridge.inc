    private final com.guichaguri.trackplayer.service.player.LxOffload offload =
        new com.guichaguri.trackplayer.service.player.LxOffload();

    @ReactMethod
    public void lxAudioOffload(String action, String value, Promise callback) {
        waitForConnection(() -> {
            try {
                callback.resolve(offload.run(binder.getPlayback(), action, value));
            } catch (RuntimeException ex) {
                callback.reject("offload_error", ex);
            }
        });
    }
