import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'screens/studio_screen.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(
    statusBarColor: Colors.transparent,
    statusBarIconBrightness: Brightness.light,
    systemNavigationBarColor: Color(0xFF090B0E),
    systemNavigationBarIconBrightness: Brightness.light,
  ));
  runApp(const SportsHudLiveApp());
}

class SportsHudLiveApp extends StatelessWidget {
  const SportsHudLiveApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Sports HUD AI Live',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        brightness: Brightness.dark,
        scaffoldBackgroundColor: const Color(0xFF090B0E),
        colorScheme: const ColorScheme.dark(
          primary: Color(0xFFF8FAFC),
          secondary: Color(0xFFE11D48),
          surface: Color(0xFF11141A),
        ),
        useMaterial3: true,
      ),
      home: const StudioScreen(),
    );
  }
}
