package com.flowday.app;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(FlowdaySettingsPlugin.class);
        registerPlugin(FlowdayBackgroundNotificationsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
