package com.mecanumbot.controller.ui.screens

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mecanumbot.controller.bluetooth.BluetoothConnectionState
import com.mecanumbot.controller.viewmodel.BotViewModel

@SuppressLint("MissingPermission")
@Composable
fun ConnectionScreen(
    viewModel: BotViewModel,
    onConnected: () -> Unit
) {
    val pairedDevices       by viewModel.pairedDevices.collectAsStateWithLifecycle()
    val connectionState     by viewModel.connectionState.collectAsStateWithLifecycle()
    val permissionsGranted  by viewModel.permissionsGranted.collectAsStateWithLifecycle()

    // Navigate to control screen as soon as we're connected
    LaunchedEffect(connectionState) {
        if (connectionState is BluetoothConnectionState.Connected) onConnected()
    }

    // Auto-connect as soon as permissions are available
    LaunchedEffect(permissionsGranted) {
        if (permissionsGranted) viewModel.autoConnect()
    }

    val isConnecting = connectionState is BluetoothConnectionState.Connecting
    val isError      = connectionState is BluetoothConnectionState.Error
    val botFound     = pairedDevices.any {
        it.name?.contains(BotViewModel.BOT_DEVICE_NAME, ignoreCase = true) == true
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Spacer(Modifier.height(32.dp))

        Text(
            text = "🤖 MecanumBot",
            fontSize = 30.sp,
            fontWeight = FontWeight.ExtraBold,
            color = MaterialTheme.colorScheme.primary
        )
        Text(
            text = "Bluetooth Controller",
            fontSize = 15.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )

        Spacer(Modifier.height(28.dp))

        StatusCard(connectionState = connectionState)

        Spacer(Modifier.height(20.dp))

        when {
            !permissionsGranted -> {
                Text(
                    text = "⚠ Bluetooth permissions required. Please grant them and restart.",
                    color = MaterialTheme.colorScheme.error,
                    fontSize = 14.sp
                )
            }

            isConnecting -> {
                // Auto-connecting spinner
                Row(verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                    Spacer(Modifier.width(12.dp))
                    Text(
                        text = "Connecting to ${BotViewModel.BOT_DEVICE_NAME}…",
                        fontSize = 15.sp
                    )
                }
            }

            isError && !botFound -> {
                // Pi not paired yet
                Text(
                    text = "\"${BotViewModel.BOT_DEVICE_NAME}\" not found in paired devices.\nGo to Android Settings → Bluetooth and pair your Raspberry Pi first.",
                    color = MaterialTheme.colorScheme.error,
                    fontSize = 14.sp
                )
                Spacer(Modifier.height(12.dp))
                Button(onClick = { viewModel.autoConnect() }, modifier = Modifier.fillMaxWidth()) {
                    Text("Retry")
                }
            }

            isError -> {
                // Pi is paired but connection failed — show retry
                Text(
                    text = (connectionState as BluetoothConnectionState.Error).message,
                    color = MaterialTheme.colorScheme.error,
                    fontSize = 14.sp
                )
                Spacer(Modifier.height(12.dp))
                Button(onClick = { viewModel.autoConnect() }, modifier = Modifier.fillMaxWidth()) {
                    Text("Retry")
                }
            }

            pairedDevices.isEmpty() -> {
                Text(
                    text = "Searching for paired devices…",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    fontSize = 14.sp
                )
            }

            else -> {
                // Show full paired list as fallback (tap any device to connect manually)
                Text(
                    text = "Paired Devices",
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier
                        .align(Alignment.Start)
                        .padding(bottom = 8.dp)
                )
                LazyColumn(modifier = Modifier.fillMaxWidth()) {
                    items(pairedDevices, key = { it.address }) { device ->
                        DeviceItem(
                            device = device,
                            isConnecting = isConnecting,
                            isBot = device.name?.contains(BotViewModel.BOT_DEVICE_NAME, ignoreCase = true) == true,
                            onClick = { viewModel.connect(device) }
                        )
                    }
                }
            }
        }

        Spacer(Modifier.height(16.dp))

        // Always show a manual refresh button at the bottom
        if (!isConnecting) {
            OutlinedButton(
                onClick = { viewModel.autoConnect() },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Scan & Reconnect")
            }
        }
    }
}

// ── Status card ───────────────────────────────────────────────────────────────

@Composable
private fun StatusCard(connectionState: BluetoothConnectionState) {
    val icon: String
    val label: String
    val color = when (connectionState) {
        is BluetoothConnectionState.Idle -> {
            icon  = "🔵"; label = "Not Connected"
            MaterialTheme.colorScheme.onSurfaceVariant
        }
        is BluetoothConnectionState.Connecting -> {
            icon  = "🟡"; label = "Connecting…"
            MaterialTheme.colorScheme.tertiary
        }
        is BluetoothConnectionState.Connected -> {
            icon  = "🟢"; label = "Connected"
            MaterialTheme.colorScheme.primary
        }
        is BluetoothConnectionState.Error -> {
            icon  = "🔴"; label = "Error: ${connectionState.message}"
            MaterialTheme.colorScheme.error
        }
    }

    Card(
        modifier = Modifier.fillMaxWidth(),
        colors   = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)
    ) {
        Row(
            modifier           = Modifier.padding(16.dp),
            verticalAlignment  = Alignment.CenterVertically
        ) {
            Text(text = icon, fontSize = 24.sp)
            Spacer(Modifier.width(12.dp))
            Text(text = label, color = color, fontWeight = FontWeight.Medium)
        }
    }
}

// ── Single device row ─────────────────────────────────────────────────────────

@SuppressLint("MissingPermission")
@Composable
private fun DeviceItem(
    device: BluetoothDevice,
    isConnecting: Boolean,
    isBot: Boolean,
    onClick: () -> Unit
) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp)
            .clickable(enabled = !isConnecting, onClick = onClick),
        colors = if (isBot) CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.primaryContainer
        ) else CardDefaults.cardColors()
    ) {
        Row(
            modifier          = Modifier.padding(16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text       = device.name ?: "Unknown Device",
                        fontWeight = FontWeight.Medium
                    )
                    if (isBot) {
                        Spacer(Modifier.width(6.dp))
                        Text(
                            text     = "🤖",
                            fontSize = 14.sp
                        )
                    }
                }
                Text(
                    text  = device.address,
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            if (isConnecting) {
                CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
            } else {
                Text(
                    text  = "CONNECT",
                    color = if (isBot) MaterialTheme.colorScheme.primary
                            else MaterialTheme.colorScheme.onSurfaceVariant,
                    fontWeight = FontWeight.Bold,
                    fontSize   = 13.sp
                )
            }
        }
    }
}
